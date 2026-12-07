/**
 * Settings page form state: built from a SettingsView, validated against the
 * shared provider schema, and turned back into the settings route's input.
 * The key never enters this state; it lives in its own field and request.
 *
 * Key store choices come from the form itself (provider and gateway) plus
 * whether the Worker has Cloudflare credentials, not from the saved settings,
 * so Secrets Store is offered on a first save. Until the admin picks a store,
 * the input leaves `keyStore` out and the server picks: Secrets Store when it
 * can, so the key stays out of D1.
 */
import {
	GATEWAY_PROVIDER_SLUG,
	KEYED_PROVIDERS,
	ROLE_LEVEL,
	ROLE_NAMES,
	DEFAULT_CODE_PATHS,
	keyInputSchema,
	providerSettingsSchema,
} from "../types.ts";
import type {
	KeyStatus,
	KeyStore,
	Provider,
	ProviderSettingsInput,
	RoleName,
	SettingsView,
} from "../types.ts";

export interface SettingsFormState {
	provider: Provider;
	model: string;
	gateway: string;
	baseURL: string;
	/** The admin's choice, or null to let the server pick. */
	keyStore: KeyStore | null;
	systemPrompt: string;
	minRole: RoleName;
	/** Writable path globs for code proposals, one per line. */
	codePaths: string;
}

/** What the form needs from the server besides the saved settings. */
export type FormContext = Pick<SettingsView, "cloudflareConfigured" | "minRoleFloor">;

export type SettingsField = keyof SettingsFormState;
export type FieldErrors = Partial<Record<SettingsField, string>>;

export const PROVIDER_LABELS: Record<Provider, string> = {
	anthropic: "Anthropic",
	openai: "OpenAI",
	google: "Google AI Studio",
	"workers-ai": "Workers AI",
	"openai-compatible": "OpenAI-compatible endpoint",
};

export const KEY_STORE_LABELS: Record<KeyStore, string> = {
	"secrets-store": "Cloudflare Secrets Store, through AI Gateway",
	settings: "Encrypted EmDash setting",
};

export const ROLE_LABELS: Record<RoleName, string> = {
	subscriber: "Subscriber",
	contributor: "Contributor",
	author: "Author",
	editor: "Editor",
	admin: "Administrator",
};

/** Suggestions only: the model field accepts any id the provider knows. */
export const MODEL_SUGGESTIONS: Record<Provider, readonly string[]> = {
	anthropic: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
	openai: ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-5.5"],
	google: ["gemini-3.8-flash", "gemini-pro-latest", "gemini-flash-latest"],
	"workers-ai": [
		"@cf/moonshotai/kimi-k2.6",
		"@cf/openai/gpt-oss-120b",
		"@cf/zai-org/glm-5.2",
		"@cf/meta/llama-4-scout-17b-16e-instruct",
	],
	"openai-compatible": [],
};

export const DEFAULT_PROVIDER: Provider = "workers-ai";
const DEFAULT_MIN_ROLE: RoleName = "editor";

export const needsKey = (provider: Provider): boolean =>
	(KEYED_PROVIDERS as readonly string[]).includes(provider);

export const usesBaseURL = (provider: Provider): boolean => provider === "openai-compatible";

/** AI Gateway BYOK covers only the providers with a gateway slug. */
export const supportsGatewayKey = (provider: Provider): boolean =>
	Object.hasOwn(GATEWAY_PROVIDER_SLUG, provider);

const higherRole = (a: RoleName, b: RoleName): RoleName => (ROLE_LEVEL[a] >= ROLE_LEVEL[b] ? a : b);

/** Roles the admin may pick: the package floor and above. */
export const roleChoices = (floor: RoleName): readonly RoleName[] =>
	ROLE_NAMES.filter((r) => ROLE_LEVEL[r] >= ROLE_LEVEL[floor]);

/**
 * Key stores to offer for the form's provider and gateway. Secrets Store needs
 * Cloudflare credentials on the Worker, a provider AI Gateway can hold a key
 * for, and a gateway in the form.
 */
export const keyStoreChoices = (
	form: Pick<SettingsFormState, "provider" | "gateway">,
	cloudflareConfigured: boolean,
): readonly KeyStore[] => {
	if (!needsKey(form.provider)) return [];
	return cloudflareConfigured && supportsGatewayKey(form.provider) && form.gateway.trim() !== ""
		? ["secrets-store", "settings"]
		: ["settings"];
};

/** The store a save lands in: the admin's offered choice, else Secrets Store when offered. */
export const effectiveKeyStore = (
	form: Pick<SettingsFormState, "provider" | "gateway" | "keyStore">,
	cloudflareConfigured: boolean,
): KeyStore | null => {
	const choices = keyStoreChoices(form, cloudflareConfigured);
	if (choices.length === 0) return null;
	if (form.keyStore !== null && choices.includes(form.keyStore)) return form.keyStore;
	return choices.includes("secrets-store") ? "secrets-store" : "settings";
};

const firstModel = (provider: Provider): string => MODEL_SUGGESTIONS[provider][0] ?? "";

export const formFromView = (view: SettingsView): SettingsFormState => {
	const s = view.settings;
	if (!s) {
		return {
			provider: DEFAULT_PROVIDER,
			model: firstModel(DEFAULT_PROVIDER),
			gateway: "",
			baseURL: "",
			keyStore: null,
			systemPrompt: "",
			minRole: higherRole(DEFAULT_MIN_ROLE, view.minRoleFloor),
			codePaths: DEFAULT_CODE_PATHS.join("\n"),
		};
	}
	return {
		provider: s.provider,
		model: s.model,
		gateway: s.gateway ?? "",
		baseURL: s.baseURL ?? "",
		keyStore: s.keyStore,
		systemPrompt: s.systemPrompt,
		minRole: higherRole(s.minRole, view.minRoleFloor),
		codePaths: (s.codePaths ?? DEFAULT_CODE_PATHS).join("\n"),
	};
};

/**
 * Switching provider keeps the model only if the user typed one that isn't a
 * suggestion for the old provider. A Secrets Store choice the new provider
 * can't use is dropped, so the server picks.
 */
export const changeProvider = (form: SettingsFormState, provider: Provider): SettingsFormState => {
	const wasSuggestion = MODEL_SUGGESTIONS[form.provider].includes(form.model) || form.model === "";
	const keepsStore = form.keyStore !== "secrets-store" || supportsGatewayKey(provider);
	return {
		...form,
		provider,
		model: wasSuggestion ? firstModel(provider) : form.model,
		keyStore: keepsStore ? form.keyStore : null,
	};
};

export type FormResult =
	| { ok: true; value: ProviderSettingsInput }
	| { ok: false; errors: FieldErrors };

const FIELD_MESSAGES: Partial<Record<SettingsField, string>> = {
	model: "Enter a model ID.",
	gateway: "Use lowercase letters, digits and dashes.",
	baseURL: "Enter an https:// URL.",
	systemPrompt: "Keep the instructions under 8,000 characters.",
	codePaths:
		"Put one pattern per line, from the repository root, using letters, digits, . _ - / and *.",
};

const SETTINGS_FIELDS: readonly SettingsField[] = [
	"provider",
	"model",
	"gateway",
	"baseURL",
	"keyStore",
	"systemPrompt",
	"minRole",
	"codePaths",
];

const isSettingsField = (key: PropertyKey | undefined): key is SettingsField =>
	typeof key === "string" && (SETTINGS_FIELDS as readonly string[]).includes(key);

/** The first field with an error, in form order, for moving focus to it. */
export const firstErrorField = (
	errors: FieldErrors & { key?: string },
): SettingsField | "key" | null => {
	const order: readonly (SettingsField | "key")[] = [
		"provider",
		"model",
		"gateway",
		"baseURL",
		"keyStore",
		"key",
		"minRole",
		"systemPrompt",
		"codePaths",
	];
	return order.find((field) => errors[field] !== undefined) ?? null;
};

/**
 * Validates the form and builds the settings route's input. `keyStore` is
 * sent only when the admin picked a store this form can offer.
 */
export const toSettings = (form: SettingsFormState, context: FormContext): FormResult => {
	const gateway = form.gateway.trim();
	const baseURL = form.baseURL.trim();
	const choices = keyStoreChoices(form, context.cloudflareConfigured);
	const keyStore = form.keyStore !== null && choices.includes(form.keyStore) ? form.keyStore : null;
	const candidate: ProviderSettingsInput = {
		provider: form.provider,
		model: form.model,
		...(gateway === "" ? {} : { gateway }),
		...(usesBaseURL(form.provider) && baseURL !== "" ? { baseURL } : {}),
		...(keyStore === null ? {} : { keyStore }),
		systemPrompt: form.systemPrompt,
		minRole: form.minRole,
		...(sameLines(codePathLines(form.codePaths), DEFAULT_CODE_PATHS)
			? {}
			: { codePaths: codePathLines(form.codePaths) }),
	};
	const errors: FieldErrors = {};
	if (usesBaseURL(form.provider) && baseURL === "") {
		errors.baseURL = "An OpenAI-compatible provider needs a base URL.";
	}
	if (
		form.keyStore === "secrets-store" &&
		gateway === "" &&
		context.cloudflareConfigured &&
		supportsGatewayKey(form.provider)
	) {
		errors.gateway = "Secrets Store keys are held by an AI Gateway. Enter the gateway ID.";
	}
	if (ROLE_LEVEL[form.minRole] < ROLE_LEVEL[context.minRoleFloor]) {
		errors.minRole = `Choose ${ROLE_LABELS[context.minRoleFloor]} or a higher role.`;
	}
	const parsed = providerSettingsSchema.safeParse(candidate);
	if (!parsed.success) {
		for (const issue of parsed.error.issues) {
			const field = issue.path[0];
			if (isSettingsField(field) && !errors[field]) {
				errors[field] = FIELD_MESSAGES[field] ?? "Check this value.";
			}
		}
	}
	if (Object.keys(errors).length > 0 || !parsed.success) return { ok: false, errors };
	const { data } = parsed;
	return {
		ok: true,
		value: {
			provider: data.provider,
			model: data.model,
			...(data.gateway === undefined ? {} : { gateway: data.gateway }),
			...(data.baseURL === undefined ? {} : { baseURL: data.baseURL }),
			...(keyStore === null ? {} : { keyStore }),
			systemPrompt: data.systemPrompt,
			minRole: data.minRole,
			...(data.codePaths === undefined ? {} : { codePaths: data.codePaths }),
		},
	};
};

const sameLines = (a: readonly string[], b: readonly string[]): boolean =>
	a.length === b.length && a.every((line, i) => line === b[i]);

/** Pure: the non-empty, trimmed lines of the writable paths field. */
export const codePathLines = (text: string): string[] =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");

/** Validates a key before it's sent. Returns an error message or null. */
export const keyError = (key: string): string | null =>
	keyInputSchema.safeParse({ key }).success
		? null
		: "A key is 8 to 4,096 characters. Paste the whole key.";

export interface KeyStatusView {
	label: "Key set" | "No key set";
	store: string | null;
	/** ISO 8601, for a <time> element. */
	updatedAt: string | null;
}

export const describeKeyStatus = (status: KeyStatus): KeyStatusView => ({
	label: status.set ? "Key set" : "No key set",
	store: status.set && status.store ? KEY_STORE_LABELS[status.store] : null,
	updatedAt: status.set ? status.updatedAt : null,
});
