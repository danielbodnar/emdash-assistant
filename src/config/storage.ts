/**
 * The storage collections behind ConfigStore, from plugin route context or,
 * outside plugin context (the chat endpoint), from EmDash's database.
 *
 * Both read the same `_plugin_storage` rows: EmDash builds `ctx.storage` with
 * PluginStorageRepository over the same plugin id, collection names and
 * indexes, all taken from CONFIG_COLLECTIONS.
 */
import { PluginStorageRepository, type RouteContext, type StorageCollection } from "emdash";
import type { EmDashDb } from "../settings/access.ts";
import { CONFIG_COLLECTIONS, PLUGIN_ID, portError, type ConfigCollection } from "../types.ts";

export type ConfigStorage = Readonly<Record<ConfigCollection, StorageCollection<unknown>>>;

const NAMES = Object.keys(CONFIG_COLLECTIONS) as ConfigCollection[];

/** Pure: every index field of a collection, unique ones included, as EmDash declares them. */
export const collectionIndexes = (name: ConfigCollection): string[] => [
	...CONFIG_COLLECTIONS[name].indexes,
	...CONFIG_COLLECTIONS[name].uniqueIndexes,
];

const build = (collection: (name: ConfigCollection) => StorageCollection<unknown>): ConfigStorage =>
	Object.fromEntries(NAMES.map((name) => [name, collection(name)])) as Record<
		ConfigCollection,
		StorageCollection<unknown>
	>;

/** From a plugin route's `ctx.storage`. Throws "unavailable" when a collection isn't declared. */
export const routeStorage = (storage: RouteContext["storage"]): ConfigStorage => {
	const collections = storage as Partial<Record<string, StorageCollection<unknown>>> | undefined;
	return build((name) => {
		const collection = collections?.[name];
		if (collection === undefined) {
			throw portError("unavailable", "The assistant's storage isn't set up on this site.");
		}
		return collection;
	});
};

/** From `locals.emdash.db`, with PluginStorageRepository. */
export const dbStorage = (db: EmDashDb): ConfigStorage =>
	build(
		(name) => new PluginStorageRepository<unknown>(db, PLUGIN_ID, name, collectionIndexes(name)),
	);
