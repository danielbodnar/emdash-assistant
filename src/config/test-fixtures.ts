/**
 * In-memory ConfigStore and SecretPort for tests. They follow the same rules
 * as the real ones: records parse with their schema, unique fields clash with
 * a "conflict" PortError, collections stop at their limit, settings return
 * their defaults when unset, and secret names are checked.
 */
import type { z } from "zod";
import {
	EXTENSION_LIMITS,
	SECRET_NAME_PATTERN,
	bundleRecordSchema,
	mcpServerConfigSchema,
	pluginToolAccessSchema,
	portError,
	presetRecordSchema,
	skillRecordSchema,
	webSearchSettingsSchema,
	type BundleRecord,
	type ConfigStore,
	type McpServerConfig,
	type PluginToolAccess,
	type PresetRecord,
	type RecordFilter,
	type RecordStore,
	type SecretName,
	type SecretPort,
	type SecretStatus,
	type SkillRecord,
	type ValueStore,
	type WebSearchSettings,
} from "../types.ts";

type Row = { id: string; enabled: boolean; bundleId?: string | null };

const matches = (record: Row, filter: RecordFilter) =>
	(filter.bundleId === undefined || (record.bundleId ?? null) === filter.bundleId) &&
	(filter.enabled === undefined || record.enabled === filter.enabled);

export const memoryRecordStore = <T extends Row>(
	schema: z.ZodType<T>,
	unique: keyof T & string,
	limit: number,
	initial: readonly T[] = [],
): RecordStore<T> & { rows: Map<string, T> } => {
	const rows = new Map<string, T>(initial.map((row) => [row.id, row]));
	return {
		rows,
		list: async (filter = {}) => [...rows.values()].filter((row) => matches(row, filter)),
		get: async (id) => rows.get(id) ?? null,
		put: async (record) => {
			const parsed = schema.safeParse(record);
			if (!parsed.success) throw portError("invalid", "That record isn't valid.");
			const value = parsed.data;
			const clash = [...rows.values()].find(
				(row) => row.id !== value.id && row[unique] === value[unique],
			);
			if (clash) throw portError("conflict", `Another record already uses that ${unique}.`);
			if (!rows.has(value.id) && rows.size >= limit) {
				throw portError("invalid", `There can be at most ${limit} of these.`);
			}
			rows.set(value.id, value);
			return value;
		},
		delete: async (id) => rows.delete(id),
	};
};

export const memoryValueStore = <T>(
	schema: z.ZodType<T>,
	initial?: T,
): ValueStore<T> & { value: T | undefined } => {
	const store = {
		value: initial,
		get: async () => store.value ?? schema.parse({}),
		set: async (value: T) => {
			const parsed = schema.safeParse(value);
			if (!parsed.success) throw portError("invalid", "Those settings aren't valid.");
			store.value = parsed.data;
			return parsed.data;
		},
	};
	return store;
};

export interface MemoryConfigInit {
	mcpServers?: readonly McpServerConfig[];
	skills?: readonly SkillRecord[];
	presets?: readonly PresetRecord[];
	bundles?: readonly BundleRecord[];
	webSearch?: WebSearchSettings;
	pluginTools?: PluginToolAccess;
}

export const memoryConfigStore = (init: MemoryConfigInit = {}) =>
	({
		mcpServers: memoryRecordStore(
			mcpServerConfigSchema,
			"name",
			EXTENSION_LIMITS.mcpServers,
			init.mcpServers,
		),
		skills: memoryRecordStore(skillRecordSchema, "name", EXTENSION_LIMITS.skills, init.skills),
		presets: memoryRecordStore(
			presetRecordSchema,
			"command",
			EXTENSION_LIMITS.presets,
			init.presets,
		),
		bundles: memoryRecordStore(bundleRecordSchema, "name", EXTENSION_LIMITS.bundles, init.bundles),
		webSearch: memoryValueStore(webSearchSettingsSchema, init.webSearch),
		pluginTools: memoryValueStore(pluginToolAccessSchema, init.pluginTools),
	}) satisfies ConfigStore;

const check = (name: SecretName) => {
	if (!SECRET_NAME_PATTERN.test(name)) throw portError("invalid", "Unknown secret.");
};

export const memorySecretPort = (
	now: () => Date = () => new Date("2026-12-06T00:00:00.000Z"),
): SecretPort & { values: Map<string, { value: string; updatedAt: string }> } => {
	const values = new Map<string, { value: string; updatedAt: string }>();
	const status = (name: SecretName): SecretStatus => {
		const entry = values.get(name);
		return { set: entry !== undefined, updatedAt: entry?.updatedAt ?? null };
	};
	return {
		values,
		put: async (name, value) => {
			check(name);
			// Same as createSecretPort: an empty value clears the secret.
			if (value === "") values.delete(name);
			else values.set(name, { value, updatedAt: now().toISOString() });
			return status(name);
		},
		status: async (name) => {
			check(name);
			return status(name);
		},
		get: async (name) => {
			check(name);
			return values.get(name)?.value ?? null;
		},
		delete: async (name) => {
			check(name);
			values.delete(name);
		},
	};
};

const STAMP = "2026-12-06T00:00:00.000Z";

/** Record builders with valid defaults, for tests. */
export const mcpServerFixture = (over: Partial<McpServerConfig> = {}): McpServerConfig =>
	mcpServerConfigSchema.parse({
		id: "srv-1",
		name: "docs",
		url: "https://mcp.example.com/mcp",
		transport: "http",
		enabled: true,
		createdAt: STAMP,
		updatedAt: STAMP,
		...over,
	});

export const skillFixture = (over: Partial<SkillRecord> = {}): SkillRecord =>
	skillRecordSchema.parse({
		id: "skill-1",
		name: "newsletter-voice",
		description: "How the newsletter is written.",
		body: "Write warmly and briefly.",
		source: { kind: "paste" },
		createdAt: STAMP,
		updatedAt: STAMP,
		...over,
	});

export const presetFixture = (over: Partial<PresetRecord> = {}): PresetRecord =>
	presetRecordSchema.parse({
		id: "preset-1",
		command: "draft-newsletter",
		label: "Draft newsletter",
		prompt: "Draft this month's newsletter from the latest posts.",
		createdAt: STAMP,
		updatedAt: STAMP,
		...over,
	});

export const bundleFixture = (over: Partial<BundleRecord> = {}): BundleRecord =>
	bundleRecordSchema.parse({
		id: "bundle-1",
		name: "newsletter-kit",
		version: "1.0.0",
		source: { kind: "paste" },
		components: {},
		createdAt: STAMP,
		updatedAt: STAMP,
		...over,
	});
