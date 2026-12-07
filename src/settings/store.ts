/**
 * Provider settings stored as one EmDash plugin setting, `provider`.
 *
 * EmDash keeps plugin settings in the options table under
 * `plugin:<pluginId>:settings:<key>`. Plugin routes reach them through
 * `ctx.settings`; the chat endpoint, outside the plugin context, builds the same
 * accessor with `pluginSettingsAccess(locals.emdash.db)` (settings/access.ts).
 * Both come from EmDash's `createSettingsAccess`, so they share the namespace.
 */
import type { SettingsAccess } from "emdash";
import { providerSettingsSchema, type ProviderSettings, type SettingsPort } from "../types.ts";

export const SETTINGS_KEY = "provider";

/** Pure: stored record → settings, or null when missing or invalid. */
export const parseStoredSettings = (raw: unknown): ProviderSettings | null => {
	if (raw === null || raw === undefined) return null;
	const parsed = providerSettingsSchema.safeParse(raw);
	return parsed.success ? parsed.data : null;
};

export const createSettingsPort = (settings: SettingsAccess): SettingsPort => ({
	async get() {
		return parseStoredSettings(await settings.get(SETTINGS_KEY));
	},
	async set(value) {
		await settings.set(SETTINGS_KEY, providerSettingsSchema.parse(value));
	},
});
