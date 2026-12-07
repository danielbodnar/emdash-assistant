/**
 * Plugin routes for the settings page. All need `plugins:manage`, which EmDash
 * checks before dispatch; the handlers check it again with `canManageSettings`.
 *
 * - GET  settings → SettingsView
 * - POST settings (ProviderSettingsInput) → SettingsView
 * - POST key (KeyInput) → KeyStatus. The key goes to the selected KeyStorePort
 *   and is never logged or returned.
 *
 * The handlers are plain functions over `SettingsHandlerDeps`, so tests call
 * them without EmDash. `settingsRoutes` adapts them to PluginRoute.
 */
import { Permissions } from "@emdash-cms/auth";
import { PluginRouteError, type PluginRoute, type RouteContext, type SettingsAccess } from "emdash";
import {
	availableKeyStores,
	chooseKeyStore,
	cloudflareCredentials,
	isKeyedProvider,
	keyTarget,
} from "../secrets/available.ts";
import { keyStatusFor, selectKeyStore } from "../secrets/select.ts";
import type { SettingsKeyStoreDeps } from "../secrets/settings-key.ts";
import {
	KEY_ROUTE,
	KEY_STORES,
	ROLE_LEVEL,
	SETTINGS_ROUTE,
	isPortError,
	keyInputSchema,
	providerSettingsSchema,
	type KeyStatus,
	type KeyStore,
	type PortErrorCode,
	type ProviderSettings,
	type ResolvedAssistantOptions,
	type SettingsView,
} from "../types.ts";
import { createSettingsPort } from "./store.ts";

/** Pure: whether a caller may read or change assistant settings. */
export const canManageSettings = (user: { role: number } | null | undefined): boolean =>
	user !== null && user !== undefined && user.role >= Permissions["plugins:manage"];

export interface SettingsHandlerDeps {
	settings: SettingsAccess;
	env: Record<string, unknown>;
	options: ResolvedAssistantOptions;
	fetch?: typeof fetch;
	encryption?: SettingsKeyStoreDeps;
}

const STATUS: Record<PortErrorCode, number> = {
	forbidden: 403,
	"not-found": 404,
	conflict: 409,
	invalid: 400,
	unavailable: 503,
};

/** Pure: PortErrors become route errors with their safe message; anything else is generic. */
export const toRouteError = (error: unknown): PluginRouteError =>
	isPortError(error)
		? new PluginRouteError(
				error.code.toUpperCase().replace("-", "_"),
				error.message,
				STATUS[error.code],
			)
		: new PluginRouteError("INTERNAL_ERROR", "Settings couldn't be saved.", 500);

const badRequest = (message: string, details?: unknown): PluginRouteError =>
	PluginRouteError.badRequest(message, details);

const storeDeps = (deps: SettingsHandlerDeps, settings: ProviderSettings) => ({
	settings,
	env: deps.env,
	options: deps.options,
	settingsAccess: deps.settings,
	...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
	...(deps.encryption === undefined ? {} : { encryption: deps.encryption }),
});

const UNSET: KeyStatus = { set: false, store: null, updatedAt: null };

export const getSettingsView = async (deps: SettingsHandlerDeps): Promise<SettingsView> => {
	const settings = await createSettingsPort(deps.settings).get();
	const base = {
		settings,
		availableKeyStores: availableKeyStores(deps.env, deps.options, settings),
		cloudflareConfigured: cloudflareCredentials(deps.env, deps.options) !== null,
		minRoleFloor: deps.options.minRole,
	};
	if (settings === null) return { ...base, key: UNSET };
	// A failing key store (revoked token, deleted gateway) mustn't lock the page:
	// the settings still load, the key shows as not set, and keyError says why.
	try {
		const key = await keyStatusFor(settings, selectKeyStore(storeDeps(deps, settings)));
		return { ...base, key };
	} catch (error) {
		return { ...base, key: UNSET, keyError: keyErrorMessage(error) };
	}
};

/** Pure: a safe reason for a failed key status read. PortError messages are safe by contract. */
export const keyErrorMessage = (error: unknown): string =>
	isPortError(error) ? error.message : "The key status couldn't be read.";

const requestedKeyStore = (input: unknown): KeyStore | undefined => {
	if (typeof input !== "object" || input === null) return undefined;
	const value = (input as { keyStore?: unknown }).keyStore;
	return (KEY_STORES as readonly unknown[]).includes(value) ? (value as KeyStore) : undefined;
};

/** Pure: input → settings to save, or a message saying what's wrong. */
export const validateSettingsInput = (
	input: unknown,
	env: Record<string, unknown>,
	options: ResolvedAssistantOptions,
): { ok: true; settings: ProviderSettings } | { ok: false; message: string; details?: unknown } => {
	const parsed = providerSettingsSchema.safeParse(input);
	if (!parsed.success) {
		const issues = parsed.error.issues.map((i) => ({
			path: i.path.join("."),
			message: i.message,
		}));
		const first = issues[0];
		return {
			ok: false,
			message: first
				? `Invalid settings: ${first.path || "input"}: ${first.message}`
				: "Invalid settings",
			// A record: EmDash forwards `details` only when it's an object.
			details: { issues },
		};
	}
	const settings = parsed.data;
	if (settings.provider === "openai-compatible" && settings.baseURL === undefined) {
		return { ok: false, message: "An OpenAI-compatible provider needs a base URL." };
	}
	if (ROLE_LEVEL[settings.minRole] < ROLE_LEVEL[options.minRole]) {
		return {
			ok: false,
			message: `The assistant is limited to ${options.minRole} and above on this site. Choose ${options.minRole} or a higher role.`,
			details: { issues: [{ path: "minRole", message: `Minimum is ${options.minRole}.` }] },
		};
	}
	const choice = chooseKeyStore(
		requestedKeyStore(input),
		availableKeyStores(env, options, settings),
	);
	if (!choice.ok) {
		return {
			ok: false,
			message:
				"Secrets Store needs the Cloudflare account id and API token on the Worker, an AI Gateway, and Anthropic, OpenAI or Google.",
		};
	}
	return { ok: true, settings: { ...settings, keyStore: choice.store } };
};

export const saveSettings = async (
	deps: SettingsHandlerDeps,
	input: unknown,
): Promise<SettingsView> => {
	const result = validateSettingsInput(input, deps.env, deps.options);
	if (!result.ok) throw badRequest(result.message, result.details);
	await createSettingsPort(deps.settings).set(result.settings);
	return getSettingsView(deps);
};

export const saveKey = async (deps: SettingsHandlerDeps, input: unknown): Promise<KeyStatus> => {
	const settings = await createSettingsPort(deps.settings).get();
	if (settings === null || !isKeyedProvider(settings.provider)) {
		throw badRequest("Save a provider that uses a key first.");
	}
	const parsed = keyInputSchema.safeParse(input);
	// No details: a validation issue could quote the key.
	if (!parsed.success) throw badRequest("The key must be 8 to 4096 characters.");
	const target = keyTarget(settings);
	if (target === null) throw badRequest("Save a provider that uses a key first.");
	try {
		return await selectKeyStore(storeDeps(deps, settings)).put(target, parsed.data.key);
	} catch (error) {
		throw toRouteError(error);
	}
};

export interface SettingsRouteDeps {
	options: ResolvedAssistantOptions;
	/** Worker env. Defaults to `env` from "cloudflare:workers". */
	env?: () => Promise<Record<string, unknown>>;
	fetch?: typeof fetch;
}

const guarded =
	<T>(run: (ctx: RouteContext) => Promise<T>) =>
	async (ctx: RouteContext): Promise<T> => {
		try {
			return await run(ctx);
		} catch (error) {
			throw error instanceof PluginRouteError ? error : toRouteError(error);
		}
	};

/** The Worker env from "cloudflare:workers", loaded lazily so tests never import it. */
export const workerEnv = async (): Promise<Record<string, unknown>> => {
	const mod = await import("cloudflare:workers");
	return mod.env as unknown as Record<string, unknown>;
};

export const settingsRoutes = (
	deps: SettingsRouteDeps,
): Record<typeof SETTINGS_ROUTE | typeof KEY_ROUTE, PluginRoute> => {
	const loadEnv = deps.env ?? workerEnv;

	const handlerDeps = async (ctx: RouteContext): Promise<SettingsHandlerDeps> => {
		if (!canManageSettings(ctx.user)) throw PluginRouteError.forbidden();
		return {
			settings: ctx.settings,
			env: await loadEnv(),
			options: deps.options,
			...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
		};
	};

	return {
		[SETTINGS_ROUTE]: {
			methods: ["GET", "POST"],
			permission: "plugins:manage",
			handler: guarded(async (ctx) => {
				const d = await handlerDeps(ctx);
				return ctx.request.method.toUpperCase() === "POST"
					? saveSettings(d, ctx.input)
					: getSettingsView(d);
			}),
		},
		[KEY_ROUTE]: {
			methods: ["POST"],
			permission: "plugins:manage",
			handler: guarded(async (ctx) => saveKey(await handlerDeps(ctx), ctx.input)),
		},
	};
};
