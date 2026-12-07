/**
 * Pure: which key stores this deployment can use, and which one a save lands in.
 *
 * `settings` is always available. `secrets-store` (a BYOK key held by AI
 * Gateway) needs the Cloudflare account id and API token env vars, a gateway in
 * the settings, and a provider AI Gateway can hold a key for.
 */
import {
	GATEWAY_PROVIDER_SLUG,
	KEYED_PROVIDERS,
	type KeyStore,
	type KeyTarget,
	type KeyedProvider,
	type Provider,
	type ProviderSettings,
	type ResolvedAssistantOptions,
} from "../types.ts";

/** A non-empty string env var, trimmed, or null. */
export const envString = (env: Record<string, unknown>, name: string): string | null => {
	const value = env[name];
	return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
};

export const isKeyedProvider = (provider: Provider): provider is KeyedProvider =>
	(KEYED_PROVIDERS as readonly string[]).includes(provider);

/** The AI Gateway provider slug, or null when AI Gateway can't hold a key for it. */
export const gatewaySlug = (provider: Provider): string | null =>
	Object.hasOwn(GATEWAY_PROVIDER_SLUG, provider)
		? GATEWAY_PROVIDER_SLUG[provider as keyof typeof GATEWAY_PROVIDER_SLUG]
		: null;

/** The Cloudflare credentials for the gateway key store, when both are set. */
export const cloudflareCredentials = (
	env: Record<string, unknown>,
	options: ResolvedAssistantOptions,
): { accountId: string; apiToken: string } | null => {
	const accountId = envString(env, options.cloudflare.accountIdEnv);
	const apiToken = envString(env, options.cloudflare.apiTokenEnv);
	return accountId !== null && apiToken !== null ? { accountId, apiToken } : null;
};

export const availableKeyStores = (
	env: Record<string, unknown>,
	options: ResolvedAssistantOptions,
	settings: ProviderSettings | null,
): readonly KeyStore[] => {
	const gateway =
		settings !== null &&
		settings.gateway !== undefined &&
		gatewaySlug(settings.provider) !== null &&
		cloudflareCredentials(env, options) !== null;
	return gateway ? ["secrets-store", "settings"] : ["settings"];
};

export type KeyStoreChoice = { ok: true; store: KeyStore } | { ok: false; requested: KeyStore };

/**
 * The store a save uses. An explicit request must be available. With no
 * request, Secrets Store wins when available, so the key stays out of D1.
 */
export const chooseKeyStore = (
	requested: KeyStore | undefined,
	available: readonly KeyStore[],
): KeyStoreChoice => {
	if (requested !== undefined) {
		return available.includes(requested)
			? { ok: true, store: requested }
			: { ok: false, requested };
	}
	return { ok: true, store: available.includes("secrets-store") ? "secrets-store" : "settings" };
};

/** The origin of an http(s) URL, or null. */
export const urlOrigin = (url: string | undefined): string | null => {
	if (url === undefined) return null;
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
	} catch {
		return null;
	}
};

/**
 * Where the key for these settings lives, or null for providers without one.
 * An openai-compatible key is bound to the base URL's origin, so changing the
 * base URL can't send a stored key to another host.
 */
export const keyTarget = (settings: ProviderSettings): KeyTarget | null => {
	if (!isKeyedProvider(settings.provider)) return null;
	const endpoint = settings.provider === "openai-compatible" ? urlOrigin(settings.baseURL) : null;
	return {
		provider: settings.provider,
		...(settings.gateway === undefined ? {} : { gateway: settings.gateway }),
		...(endpoint === null ? {} : { endpoint }),
	};
};
