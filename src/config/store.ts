/**
 * ConfigStore over EmDash plugin storage collections and plugin settings.
 *
 * Records are stored under their `id` and parsed with their zod schema on
 * every read; rows that don't parse are skipped. Writes are parsed first,
 * checked against the collection's limit and unique field, then stored.
 * `webSearch` and `pluginTools` are single JSON plugin settings that read as
 * their schema defaults when unset or unreadable.
 */
import type { SettingsAccess, StorageCollection } from "emdash";
import type { z } from "zod";
import {
	CONFIG_COLLECTIONS,
	CONFIG_SETTINGS,
	EXTENSION_LIMITS,
	bundleRecordSchema,
	mcpServerConfigSchema,
	pluginToolAccessSchema,
	portError,
	presetRecordSchema,
	skillRecordSchema,
	webSearchSettingsSchema,
	type ConfigCollection,
	type ConfigStore,
	type RecordFilter,
	type RecordStore,
	type ValueStore,
} from "../types.ts";

export interface ConfigStoreDeps {
	storage: Readonly<Record<ConfigCollection, StorageCollection<unknown>>>;
	settings: SettingsAccess;
}

type Row = { id: string; enabled: boolean; bundleId?: string | null };
type Where = Record<string, string | null>;

/** EmDash's storage query page size cap. */
const PAGE_SIZE = 100;
/** Stops a cursor that never ends. Every collection is capped well below this. */
const MAX_PAGES = 20;

export interface RecordSpec<T extends Row> {
	collection: ConfigCollection;
	schema: z.ZodType<T>;
	/** The collection's unique field. */
	unique: keyof T & string;
	limit: number;
}

/** Pure: whether a record passes a filter. A record without `bundleId` counts as null. */
export const matchesFilter = (record: Row, filter: RecordFilter): boolean =>
	(filter.bundleId === undefined || (record.bundleId ?? null) === filter.bundleId) &&
	(filter.enabled === undefined || record.enabled === filter.enabled);

/**
 * Pure: the storage `where` for a filter, on indexed fields only. `enabled`
 * is filtered after reading instead: JSON booleans don't compare the same way
 * on SQLite and Postgres, and every collection is small.
 */
export const whereFor = (collection: ConfigCollection, filter: RecordFilter): Where => {
	const indexed: readonly string[] = CONFIG_COLLECTIONS[collection].indexes;
	return filter.bundleId !== undefined && indexed.includes("bundleId")
		? { bundleId: filter.bundleId }
		: {};
};

/** Pure: whether a storage error is a unique index violation (SQLite or Postgres). */
export const isUniqueViolation = (error: unknown): boolean =>
	error instanceof Error && /unique constraint|duplicate key/i.test(error.message);

const queryAll = async (
	collection: StorageCollection<unknown>,
	where: Where,
): Promise<readonly { id: string; data: unknown }[]> => {
	const rows: { id: string; data: unknown }[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < MAX_PAGES; page += 1) {
		const result = await collection.query({
			where,
			limit: PAGE_SIZE,
			...(cursor === undefined ? {} : { cursor }),
		});
		rows.push(...result.items);
		if (!result.hasMore || result.cursor === undefined) break;
		cursor = result.cursor;
	}
	return rows;
};

const clash = (field: string) =>
	portError("conflict", `Another record already uses that ${field}.`);

export const createRecordStore = <T extends Row>(
	collection: StorageCollection<unknown>,
	spec: RecordSpec<T>,
): RecordStore<T> => {
	const parse = (data: unknown): T | null => {
		const parsed = spec.schema.safeParse(data);
		return parsed.success ? parsed.data : null;
	};

	return {
		async list(filter = {}) {
			const rows = await queryAll(collection, whereFor(spec.collection, filter));
			return rows
				.map((row) => parse(row.data))
				.filter((record): record is T => record !== null && matchesFilter(record, filter));
		},

		async get(id) {
			return parse(await collection.get(id));
		},

		async put(record) {
			const parsed = spec.schema.safeParse(record);
			if (!parsed.success) throw portError("invalid", "That record isn't valid.");
			const value = parsed.data;

			if (!(await collection.exists(value.id)) && (await collection.count()) >= spec.limit) {
				throw portError("invalid", `There can be at most ${spec.limit} of these.`);
			}

			const uniqueValue = value[spec.unique];
			if (typeof uniqueValue === "string") {
				const same = await collection.query({ where: { [spec.unique]: uniqueValue }, limit: 2 });
				if (same.items.some((row) => row.id !== value.id)) throw clash(spec.unique);
			}

			try {
				await collection.put(value.id, value);
			} catch (error) {
				// Two writes can pass the check above at once; the unique index decides.
				if (isUniqueViolation(error)) throw clash(spec.unique);
				throw error;
			}
			return value;
		},

		async delete(id) {
			return collection.delete(id);
		},
	};
};

export const createValueStore = <T>(
	settings: SettingsAccess,
	name: string,
	schema: z.ZodType<T>,
): ValueStore<T> => ({
	async get() {
		let stored: unknown = null;
		try {
			stored = await settings.get(name);
		} catch {
			// An unreadable setting reads as the defaults, like an unset one.
		}
		const parsed = schema.safeParse(stored);
		return parsed.success ? parsed.data : schema.parse({});
	},

	async set(value) {
		const parsed = schema.safeParse(value);
		if (!parsed.success) throw portError("invalid", "Those settings aren't valid.");
		await settings.set(name, parsed.data);
		return parsed.data;
	},
});

export const createConfigStore = ({ storage, settings }: ConfigStoreDeps): ConfigStore => ({
	mcpServers: createRecordStore(storage.mcpServers, {
		collection: "mcpServers",
		schema: mcpServerConfigSchema,
		unique: "name",
		limit: EXTENSION_LIMITS.mcpServers,
	}),
	skills: createRecordStore(storage.skills, {
		collection: "skills",
		schema: skillRecordSchema,
		unique: "name",
		limit: EXTENSION_LIMITS.skills,
	}),
	presets: createRecordStore(storage.presets, {
		collection: "presets",
		schema: presetRecordSchema,
		unique: "command",
		limit: EXTENSION_LIMITS.presets,
	}),
	bundles: createRecordStore(storage.bundles, {
		collection: "bundles",
		schema: bundleRecordSchema,
		unique: "name",
		limit: EXTENSION_LIMITS.bundles,
	}),
	webSearch: createValueStore(settings, CONFIG_SETTINGS.webSearch, webSearchSettingsSchema),
	pluginTools: createValueStore(settings, CONFIG_SETTINGS.pluginTools, pluginToolAccessSchema),
});
