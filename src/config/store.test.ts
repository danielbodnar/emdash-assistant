import { describe, expect, test } from "bun:test";
import type { SettingsAccess, StorageCollection } from "emdash";
import {
	EXTENSION_LIMITS,
	isPortError,
	webSearchSettingsSchema,
	type ConfigCollection,
} from "../types.ts";
import { createConfigStore, isUniqueViolation, matchesFilter, whereFor } from "./store.ts";
import { bundleFixture, mcpServerFixture, presetFixture, skillFixture } from "./test-fixtures.ts";

type Doc = { id: string; data: unknown };

const field = (data: unknown, key: string) =>
	typeof data === "object" && data !== null ? (data as Record<string, unknown>)[key] : undefined;

/**
 * A StorageCollection over a Map, with the parts ConfigStore uses: equality
 * `where` on top-level fields, paging, count, and an optional unique field
 * enforced the way a unique index would be.
 */
const memoryCollection = (opts: { unique?: string; pageSize?: number } = {}) => {
	const rows = new Map<string, unknown>();
	const filtered = (where: Record<string, unknown> = {}): Doc[] =>
		[...rows]
			.filter(([, data]) =>
				Object.entries(where).every(([key, value]) => (field(data, key) ?? null) === value),
			)
			.map(([id, data]) => ({ id, data }));
	const queries: Record<string, unknown>[] = [];
	const collection = {
		get: async (id: string) => (rows.has(id) ? structuredClone(rows.get(id)) : null),
		exists: async (id: string) => rows.has(id),
		put: async (id: string, data: unknown) => {
			const { unique } = opts;
			if (unique !== undefined) {
				const taken = [...rows].some(
					([other, row]) => other !== id && field(row, unique) === field(data, unique),
				);
				if (taken) throw new Error("UNIQUE constraint failed: _plugin_storage index");
			}
			rows.set(id, structuredClone(data));
		},
		delete: async (id: string) => rows.delete(id),
		count: async () => rows.size,
		query: async (
			options: { where?: Record<string, unknown>; limit?: number; cursor?: string } = {},
		) => {
			queries.push(options.where ?? {});
			const all = filtered(options.where);
			const size = Math.min(options.limit ?? 50, opts.pageSize ?? 100);
			const start = options.cursor === undefined ? 0 : Number(options.cursor);
			const items = all.slice(start, start + size);
			const next = start + size;
			return next < all.length
				? { items, hasMore: true, cursor: String(next) }
				: { items, hasMore: false };
		},
	};
	return { rows, queries, collection: collection as unknown as StorageCollection<unknown> };
};

const memorySettings = () => {
	const values = new Map<string, unknown>();
	const settings = {
		get: async (key: string) => (values.has(key) ? structuredClone(values.get(key)) : null),
		set: async (key: string, value: unknown) => {
			values.set(key, structuredClone(value));
		},
		delete: async (key: string) => values.delete(key),
	};
	return { values, settings: settings as unknown as SettingsAccess };
};

const setup = (pageSize?: number) => {
	const opts = (unique: string) => ({ unique, ...(pageSize === undefined ? {} : { pageSize }) });
	const cols = {
		mcpServers: memoryCollection(opts("name")),
		skills: memoryCollection(opts("name")),
		presets: memoryCollection(opts("command")),
		bundles: memoryCollection(opts("name")),
	} satisfies Record<ConfigCollection, unknown>;
	const { values, settings } = memorySettings();
	const config = createConfigStore({
		storage: {
			mcpServers: cols.mcpServers.collection,
			skills: cols.skills.collection,
			presets: cols.presets.collection,
			bundles: cols.bundles.collection,
		},
		settings,
	});
	return { cols, values, config };
};

const portCode = async (p: Promise<unknown>) => {
	try {
		await p;
	} catch (error) {
		return isPortError(error) ? error.code : "other";
	}
	return "none";
};

describe("records", () => {
	test("put parses and stores under the id; get reads it back", async () => {
		const { cols, config } = setup();
		const saved = await config.mcpServers.put(mcpServerFixture());
		expect(cols.mcpServers.rows.get("srv-1")).toEqual(saved);
		expect(await config.mcpServers.get("srv-1")).toEqual(saved);
		expect(await config.mcpServers.get("missing")).toBeNull();
	});

	test("rows that don't parse are skipped by list and read as null by get", async () => {
		const { cols, config } = setup();
		await config.skills.put(skillFixture());
		await cols.skills.collection.put("broken", { id: "broken", name: "Not A Slug" });
		await cols.skills.collection.put("junk", "not an object");
		const list = await config.skills.list();
		expect(list.map((s) => s.id)).toEqual(["skill-1"]);
		expect(await config.skills.get("broken")).toBeNull();
	});

	test("an invalid record is refused as invalid and not stored", async () => {
		const { cols, config } = setup();
		const bad = { ...presetFixture(), command: "/Not valid" };
		expect(await portCode(config.presets.put(bad))).toBe("invalid");
		expect(cols.presets.rows.size).toBe(0);
	});

	test("a full collection refuses a new record but still accepts updates", async () => {
		const { config } = setup();
		for (let i = 0; i < EXTENSION_LIMITS.mcpServers; i += 1) {
			await config.mcpServers.put(mcpServerFixture({ id: `srv-${i}`, name: `server-${i}` }));
		}
		expect(
			await portCode(config.mcpServers.put(mcpServerFixture({ id: "one-more", name: "extra" }))),
		).toBe("invalid");
		const updated = await config.mcpServers.put(
			mcpServerFixture({ id: "srv-0", name: "server-0", description: "changed" }),
		);
		expect(updated.description).toBe("changed");
	});

	test("a unique field used by another record is a conflict", async () => {
		const { cols, config } = setup();
		await config.presets.put(presetFixture());
		const other = presetFixture({ id: "preset-2" });
		expect(await portCode(config.presets.put(other))).toBe("conflict");
		expect(cols.presets.rows.has("preset-2")).toBe(false);
		// The same record keeps its own command.
		expect((await config.presets.put(presetFixture({ label: "Renamed" }))).label).toBe("Renamed");
	});

	test("a unique index violation from storage is a conflict too", async () => {
		const { cols, config } = setup();
		const store = cols.bundles.collection;
		const query = store.query.bind(store);
		// The pre-check misses the clash, as it would in a race.
		store.query = async (options) =>
			options?.where?.name === undefined ? query(options) : { items: [], hasMore: false };
		await config.bundles.put(bundleFixture());
		expect(await portCode(config.bundles.put(bundleFixture({ id: "bundle-2" })))).toBe("conflict");
	});

	test("list filters by bundle and enabled, querying indexed fields only", async () => {
		const { cols, config } = setup();
		await config.skills.put(skillFixture({ id: "a", name: "a" }));
		await config.skills.put(skillFixture({ id: "b", name: "b", enabled: false }));
		await config.skills.put(skillFixture({ id: "c", name: "c", bundleId: "kit" }));
		expect((await config.skills.list({ bundleId: null })).map((s) => s.id)).toEqual(["a", "b"]);
		expect((await config.skills.list({ enabled: true })).map((s) => s.id)).toEqual(["a", "c"]);
		expect((await config.skills.list({ bundleId: "kit", enabled: true })).map((s) => s.id)).toEqual(
			["c"],
		);
		expect(cols.skills.queries).toContainEqual({ bundleId: "kit" });
		expect(cols.skills.queries.some((where) => "enabled" in where)).toBe(false);
	});

	test("list follows the cursor through every page", async () => {
		const { config } = setup(2);
		for (let i = 0; i < 5; i += 1) {
			await config.presets.put(presetFixture({ id: `p${i}`, command: `cmd-${i}` }));
		}
		expect((await config.presets.list()).map((p) => p.id)).toEqual(["p0", "p1", "p2", "p3", "p4"]);
	});

	test("delete says whether a record was there", async () => {
		const { config } = setup();
		await config.bundles.put(bundleFixture());
		expect(await config.bundles.delete("bundle-1")).toBe(true);
		expect(await config.bundles.delete("bundle-1")).toBe(false);
	});
});

describe("values", () => {
	test("unset settings read as the schema defaults", async () => {
		const { config } = setup();
		expect(await config.webSearch.get()).toEqual(webSearchSettingsSchema.parse({}));
		expect(await config.pluginTools.get()).toEqual({ plugins: {} });
	});

	test("invalid stored settings read as the defaults", async () => {
		const { values, config } = setup();
		values.set("webSearch", { maxResults: 9999 });
		expect((await config.webSearch.get()).maxResults).toBe(5);
	});

	test("set parses, stores and returns the parsed value", async () => {
		const { values, config } = setup();
		const saved = await config.webSearch.set({
			...webSearchSettingsSchema.parse({}),
			enabled: true,
			api: "tavily",
		});
		expect(saved.api).toBe("tavily");
		expect(values.get("webSearch")).toEqual(saved);
		expect(await config.webSearch.get()).toEqual(saved);
	});

	test("set refuses an invalid value", async () => {
		const { values, config } = setup();
		const bad = { ...webSearchSettingsSchema.parse({}), maxResults: 0 };
		expect(await portCode(config.webSearch.set(bad))).toBe("invalid");
		expect(values.has("webSearch")).toBe(false);
	});
});

describe("helpers", () => {
	test("matchesFilter treats a missing bundleId as null", () => {
		expect(matchesFilter({ id: "x", enabled: true }, { bundleId: null })).toBe(true);
		expect(matchesFilter({ id: "x", enabled: true }, { bundleId: "kit" })).toBe(false);
		expect(matchesFilter({ id: "x", enabled: false }, { enabled: true })).toBe(false);
	});

	test("whereFor only uses indexed fields", () => {
		expect(whereFor("skills", { bundleId: "kit", enabled: true })).toEqual({ bundleId: "kit" });
		expect(whereFor("bundles", { bundleId: "kit" })).toEqual({});
		expect(whereFor("presets", {})).toEqual({});
	});

	test("isUniqueViolation recognises SQLite and Postgres messages", () => {
		expect(isUniqueViolation(new Error("UNIQUE constraint failed: idx"))).toBe(true);
		expect(isUniqueViolation(new Error('duplicate key value violates unique constraint "x"'))).toBe(
			true,
		);
		expect(isUniqueViolation(new Error("disk I/O error"))).toBe(false);
		expect(isUniqueViolation("UNIQUE")).toBe(false);
	});
});
