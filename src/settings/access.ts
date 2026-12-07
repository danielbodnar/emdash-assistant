/**
 * The plugin's settings, for code outside the plugin context (the chat
 * endpoint). Same function and plugin id as EmDash's own `ctx.settings`, so it
 * reads and writes the same options-table rows. Built with KEY_SECRET_SCHEMA,
 * so `get()` on a key setting returns the decrypted key.
 *
 * Usage in an Astro endpoint: `pluginSettingsAccess(locals.emdash.db)`.
 */
import { createSettingsAccess, OptionsRepository, type SettingsAccess } from "emdash";
import { KEY_SECRET_SCHEMA, type EncryptionKeys } from "../secrets/settings-key.ts";
import { PLUGIN_ID } from "../types.ts";

/** The database handle EmDash's OptionsRepository takes (`locals.emdash.db`). */
export type EmDashDb = ConstructorParameters<typeof OptionsRepository>[0];

export const pluginSettingsAccess = (db: EmDashDb, keys?: EncryptionKeys): SettingsAccess =>
	createSettingsAccess(new OptionsRepository(db), PLUGIN_ID, { ...KEY_SECRET_SCHEMA }, keys);
