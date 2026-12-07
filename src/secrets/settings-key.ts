/**
 * Key store in EmDash's encrypted plugin settings (EMDASH_ENCRYPTION_KEY).
 *
 * Each keyed provider has two settings:
 * - `providerKey.<provider>`: the key, as EmDash's AES-GCM envelope from
 *   `encryptPluginSetting`. Written encrypted, so it never reaches D1 in plain
 *   text whatever schema the SettingsAccess was built with.
 * - `providerKeyMeta.<provider>`: `{ updatedAt, endpoint? }`, plain, for status.
 *   `endpoint` is the base URL origin an openai-compatible key was saved for;
 *   the key is only used while the settings point at that origin.
 *
 * Status reads only the meta setting. A SettingsAccess built without
 * KEY_SECRET_SCHEMA (the plugin's own `ctx.settings`) refuses to read an
 * envelope, so resolve() runs on one built with it (settings/access.ts), or
 * decodes a raw envelope itself.
 *
 * The plugin must not declare these names in `admin.settingsSchema`: EmDash
 * would then expect a plain string on write.
 */
import {
	decodePluginSettingValue,
	encryptPluginSetting,
	isEncryptedPluginSetting,
	type SettingField,
	type SettingsAccess,
} from "emdash";
import {
	KEYED_PROVIDERS,
	PLUGIN_ID,
	portError,
	type KeyStatus,
	type KeyStorePort,
	type KeyTarget,
	type KeyedProvider,
} from "../types.ts";

export const keySettingName = (provider: KeyedProvider): string => `providerKey.${provider}`;
export const keyMetaSettingName = (provider: KeyedProvider): string =>
	`providerKeyMeta.${provider}`;

/** Declares every key setting as an EmDash secret, for reading keys back. */
export const KEY_SECRET_SCHEMA: Readonly<Record<string, SettingField>> = Object.fromEntries(
	KEYED_PROVIDERS.map((p) => [keySettingName(p), { type: "secret", label: `${p} API key` }]),
);

/** Encryption keys, as EmDash's `resolvePluginEncryptionKeys` returns them. */
export type EncryptionKeys = Parameters<typeof encryptPluginSetting>[3];

export interface SettingsKeyStoreDeps {
	/** Defaults to EMDASH_ENCRYPTION_KEY from the environment. */
	keys?: EncryptionKeys;
	now?: () => Date;
}

const UNSET: KeyStatus = { set: false, store: null, updatedAt: null };

/** Pure: the endpoint a stored key was saved for, if any. */
const metaEndpoint = (meta: unknown): string | null => {
	if (typeof meta !== "object" || meta === null) return null;
	const endpoint = (meta as { endpoint?: unknown }).endpoint;
	return typeof endpoint === "string" ? endpoint : null;
};

/**
 * Pure: whether a stored key may be used for the target. A target with an
 * endpoint only matches a key saved for that same endpoint.
 */
export const metaMatches = (meta: unknown, target: KeyTarget): boolean =>
	target.endpoint === undefined || metaEndpoint(meta) === target.endpoint;

/**
 * Pure: stored meta → KeyStatus. With a target, a key saved for another
 * endpoint counts as not set.
 */
export const metaStatus = (meta: unknown, target?: KeyTarget): KeyStatus => {
	if (typeof meta !== "object" || meta === null) return UNSET;
	if (target !== undefined && !metaMatches(meta, target)) return UNSET;
	const updatedAt = (meta as { updatedAt?: unknown }).updatedAt;
	return typeof updatedAt === "string" ? { set: true, store: "settings", updatedAt } : UNSET;
};

const cantEncrypt = () =>
	portError(
		"unavailable",
		"EmDash can't encrypt the key. Set EMDASH_ENCRYPTION_KEY on the Worker.",
	);
const cantDecrypt = () =>
	portError("unavailable", "The stored key can't be decrypted. Save the key again.");

export const createSettingsKeyStore = (
	settings: SettingsAccess,
	deps: SettingsKeyStoreDeps = {},
): KeyStorePort => {
	const now = deps.now ?? (() => new Date());

	return {
		store: "settings",

		async put(target, key) {
			const name = keySettingName(target.provider);
			const envelope = await encryptPluginSetting(PLUGIN_ID, name, key, deps.keys).catch(() => {
				throw cantEncrypt();
			});
			await settings.set(name, envelope);
			const meta = {
				updatedAt: now().toISOString(),
				...(target.endpoint === undefined ? {} : { endpoint: target.endpoint }),
			};
			await settings.set(keyMetaSettingName(target.provider), meta);
			return metaStatus(meta, target);
		},

		async status(target) {
			return metaStatus(await settings.get(keyMetaSettingName(target.provider)), target);
		},

		async resolve(target) {
			const name = keySettingName(target.provider);
			// A key saved for another base URL is never sent to this one.
			if (!metaMatches(await settings.get(keyMetaSettingName(target.provider)), target)) {
				return { kind: "none" };
			}
			let value: unknown;
			try {
				value = await settings.get(name);
				if (isEncryptedPluginSetting(value)) {
					value = await decodePluginSettingValue(
						PLUGIN_ID,
						name,
						value,
						KEY_SECRET_SCHEMA,
						deps.keys,
					);
				}
			} catch {
				throw cantDecrypt();
			}
			return typeof value === "string" && value !== ""
				? { kind: "api-key", apiKey: value }
				: { kind: "none" };
		},
	};
};
