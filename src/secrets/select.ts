/**
 * Picks the KeyStorePort for the saved settings and turns it into ProviderAuth.
 * Used by the settings routes and the chat endpoint, so both agree on where a
 * key lives.
 */
import type { SettingsAccess } from "emdash";
import type {
	KeyStatus,
	KeyStorePort,
	ProviderAuth,
	ProviderSettings,
	ResolvedAssistantOptions,
} from "../types.ts";
import { availableKeyStores, cloudflareCredentials, keyTarget } from "./available.ts";
import { createGatewayKeyStore } from "./gateway.ts";
import { createSettingsKeyStore, type SettingsKeyStoreDeps } from "./settings-key.ts";

export interface KeyStoreDeps {
	settings: ProviderSettings;
	env: Record<string, unknown>;
	options: ResolvedAssistantOptions;
	settingsAccess: SettingsAccess;
	fetch?: typeof fetch;
	encryption?: SettingsKeyStoreDeps;
}

/**
 * The store named by `settings.keyStore`. When Secrets Store was chosen but
 * this deployment can no longer reach it (token or gateway removed), the
 * encrypted-settings store answers, which reports no key until one is saved.
 */
export const selectKeyStore = (deps: KeyStoreDeps): KeyStorePort => {
	const available = availableKeyStores(deps.env, deps.options, deps.settings);
	const credentials = cloudflareCredentials(deps.env, deps.options);
	if (
		deps.settings.keyStore === "secrets-store" &&
		available.includes("secrets-store") &&
		credentials
	) {
		return createGatewayKeyStore({
			...credentials,
			...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
		});
	}
	return createSettingsKeyStore(deps.settingsAccess, deps.encryption);
};

const NO_KEY: KeyStatus = { set: false, store: null, updatedAt: null };

/** Key status for the saved settings; unset for providers without a key. */
export const keyStatusFor = async (
	settings: ProviderSettings,
	store: KeyStorePort,
): Promise<KeyStatus> => {
	const target = keyTarget(settings);
	return target === null ? NO_KEY : store.status(target);
};

/** How the model call authenticates. Workers AI uses the binding. */
export const resolveProviderAuth = async (
	settings: ProviderSettings,
	store: KeyStorePort,
): Promise<ProviderAuth> => {
	const target = keyTarget(settings);
	return target === null ? { kind: "binding" } : store.resolve(target);
};
