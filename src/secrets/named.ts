/**
 * SecretPort over EmDash's encrypted plugin settings.
 *
 * Each secret has two settings:
 * - `secret.<name>`: `{ sealed }`, where `sealed` is the AES-GCM envelope
 *   from `encryptPluginSetting`, bound to the plugin id and this setting name.
 * - `secretMeta.<name>`: `{ updatedAt }`, plain, for status.
 *
 * The envelope is wrapped because EmDash's SettingsAccess refuses to return a
 * bare envelope for a setting its schema doesn't declare as a secret, and
 * secret names are dynamic (`mcp.<serverId>`). Wrapped, any SettingsAccess
 * (the route's `ctx.settings` or the endpoint's own) returns it as plain
 * JSON, and `get` decrypts it here. A bare envelope is still read, for a
 * SettingsAccess that hands one back.
 *
 * The plugin must not declare these names in `admin.settingsSchema`.
 */
import {
	decodePluginSettingValue,
	encryptPluginSetting,
	isEncryptedPluginSetting,
	type EncryptedPluginSetting,
	type SettingsAccess,
} from "emdash";
import {
	PLUGIN_ID,
	SECRET_NAME_PATTERN,
	portError,
	type SecretName,
	type SecretPort,
	type SecretStatus,
} from "../types.ts";
import type { SettingsKeyStoreDeps } from "./settings-key.ts";

export const secretSettingName = (name: SecretName): string => `secret.${name}`;
export const secretMetaSettingName = (name: SecretName): string => `secretMeta.${name}`;

const UNSET: SecretStatus = { set: false, updatedAt: null };

/** Pure: stored meta → SecretStatus. Anything malformed reads as unset. */
export const secretStatusFromMeta = (meta: unknown): SecretStatus => {
	if (typeof meta !== "object" || meta === null) return UNSET;
	const updatedAt = (meta as { updatedAt?: unknown }).updatedAt;
	return typeof updatedAt === "string" ? { set: true, updatedAt } : UNSET;
};

/** Pure: the envelope inside a stored value, bare or wrapped; null if there is none. */
export const envelopeOf = (stored: unknown): EncryptedPluginSetting | null => {
	if (isEncryptedPluginSetting(stored)) return stored;
	if (typeof stored !== "object" || stored === null) return null;
	const sealed = (stored as { sealed?: unknown }).sealed;
	return isEncryptedPluginSetting(sealed) ? sealed : null;
};

const checkName = (name: SecretName): void => {
	if (!SECRET_NAME_PATTERN.test(name)) throw portError("invalid", "Unknown secret.");
};

const cantEncrypt = () =>
	portError(
		"unavailable",
		"EmDash can't encrypt the secret. Set EMDASH_ENCRYPTION_KEY on the Worker.",
	);
const cantDecrypt = () =>
	portError("unavailable", "A stored secret can't be decrypted. Save it again.");

export const createSecretPort = (
	settings: SettingsAccess,
	deps: SettingsKeyStoreDeps = {},
): SecretPort => {
	const now = deps.now ?? (() => new Date());

	const remove = async (name: SecretName): Promise<void> => {
		await settings.delete(secretSettingName(name));
		await settings.delete(secretMetaSettingName(name));
	};

	return {
		async put(name, value) {
			checkName(name);
			if (value === "") {
				await remove(name);
				return UNSET;
			}
			const setting = secretSettingName(name);
			const sealed = await encryptPluginSetting(PLUGIN_ID, setting, value, deps.keys).catch(() => {
				throw cantEncrypt();
			});
			await settings.set(setting, { sealed });
			const meta = { updatedAt: now().toISOString() };
			await settings.set(secretMetaSettingName(name), meta);
			return secretStatusFromMeta(meta);
		},

		async status(name) {
			checkName(name);
			return secretStatusFromMeta(await settings.get(secretMetaSettingName(name)));
		},

		async get(name) {
			checkName(name);
			const setting = secretSettingName(name);
			let stored: unknown;
			try {
				stored = await settings.get(setting);
			} catch {
				throw cantDecrypt();
			}
			if (stored === null || stored === undefined) return null;
			const sealed = envelopeOf(stored);
			if (sealed === null) throw cantDecrypt();
			let value: unknown;
			try {
				value = await decodePluginSettingValue(
					PLUGIN_ID,
					setting,
					sealed,
					{ [setting]: { type: "secret", label: name } },
					deps.keys,
				);
			} catch {
				throw cantDecrypt();
			}
			return typeof value === "string" && value !== "" ? value : null;
		},

		async delete(name) {
			checkName(name);
			await remove(name);
		},
	};
};
