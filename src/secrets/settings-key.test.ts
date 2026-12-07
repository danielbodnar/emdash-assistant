import { describe, expect, test } from "bun:test";
import {
	createSettingsAccess,
	isEncryptedPluginSetting,
	resolvePluginEncryptionKeys,
	type OptionsRepository,
} from "emdash";
import { isPortError } from "../types.ts";
import {
	KEY_SECRET_SCHEMA,
	createSettingsKeyStore,
	keyMetaSettingName,
	keySettingName,
	metaStatus,
} from "./settings-key.ts";

const KEY = "sk-ant-settings-0123456789";

/** The options table, as a Map. Covers the methods createSettingsAccess calls. */
const fakeOptions = () => {
	const rows = new Map<string, unknown>();
	const repo = {
		get: async (name: string) => (rows.has(name) ? rows.get(name) : null),
		set: async (name: string, value: unknown) => {
			rows.set(name, structuredClone(value));
		},
		delete: async (name: string) => rows.delete(name),
		getByPrefix: async (prefix: string) =>
			new Map([...rows].filter(([name]) => name.startsWith(prefix))),
	};
	return { rows, repo: repo as unknown as OptionsRepository };
};

const encryptionKey = () => {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	const body = Buffer.from(bytes).toString("base64url");
	return resolvePluginEncryptionKeys({ EMDASH_ENCRYPTION_KEY: `emdash_enc_v1_${body}` });
};

const now = () => new Date("2026-12-06T12:00:00.000Z");

const setup = async () => {
	const keys = await encryptionKey();
	const { rows, repo } = fakeOptions();
	// What plugin routes get as ctx.settings: no schema for the key settings.
	const routeSettings = createSettingsAccess(repo, "emdash-assistant", {}, keys);
	// What the endpoint builds with pluginSettingsAccess(db).
	const endpointSettings = createSettingsAccess(
		repo,
		"emdash-assistant",
		{ ...KEY_SECRET_SCHEMA },
		keys,
	);
	return {
		rows,
		keys,
		write: createSettingsKeyStore(routeSettings, { keys, now }),
		read: createSettingsKeyStore(endpointSettings, { keys, now }),
	};
};

const target = { provider: "anthropic" } as const;

describe("put", () => {
	test("stores an encrypted envelope, never the plain key", async () => {
		const { rows, write } = await setup();
		const status = await write.put(target, KEY);

		expect(status).toEqual({ set: true, store: "settings", updatedAt: "2026-12-06T12:00:00.000Z" });
		const stored = rows.get("plugin:emdash-assistant:settings:providerKey.anthropic");
		expect(isEncryptedPluginSetting(stored)).toBe(true);
		expect(JSON.stringify([...rows])).not.toContain(KEY);
		expect(JSON.stringify(status)).not.toContain(KEY);
	});

	test("rotating replaces the stored key", async () => {
		const { write, read } = await setup();
		await write.put(target, KEY);
		await write.put(target, `${KEY}-rotated`);
		expect(await read.resolve(target)).toEqual({ kind: "api-key", apiKey: `${KEY}-rotated` });
	});

	test("fails as unavailable without an encryption key", async () => {
		const { repo } = fakeOptions();
		const port = createSettingsKeyStore(createSettingsAccess(repo, "emdash-assistant", {}, null), {
			keys: null,
		});
		const err = await port.put(target, KEY).catch((e) => e);
		expect(isPortError(err) && err.code).toBe("unavailable");
		expect(err.message).not.toContain(KEY);
	});
});

describe("status", () => {
	test("reads the meta setting through the route's own settings", async () => {
		const { write } = await setup();
		expect(await write.status(target)).toEqual({ set: false, store: null, updatedAt: null });
		await write.put(target, KEY);
		expect((await write.status(target)).set).toBe(true);
		expect(await write.status({ provider: "openai" })).toEqual({
			set: false,
			store: null,
			updatedAt: null,
		});
	});
});

describe("resolve", () => {
	test("the endpoint's accessor reads what the route wrote", async () => {
		const { write, read } = await setup();
		await write.put(target, KEY);
		expect(await read.resolve(target)).toEqual({ kind: "api-key", apiKey: KEY });
	});

	test("decodes a raw envelope when the accessor returns one", async () => {
		const { write, rows, keys } = await setup();
		await write.put(target, KEY);
		const envelope = rows.get("plugin:emdash-assistant:settings:providerKey.anthropic");
		const raw = {
			get: async (name: string) => (name === keySettingName("anthropic") ? envelope : null),
		} as unknown as Parameters<typeof createSettingsKeyStore>[0];
		expect(await createSettingsKeyStore(raw, { keys }).resolve(target)).toEqual({
			kind: "api-key",
			apiKey: KEY,
		});
	});

	test("none when no key was saved", async () => {
		const { read } = await setup();
		expect(await read.resolve(target)).toEqual({ kind: "none" });
	});

	test("a key encrypted with another EMDASH_ENCRYPTION_KEY is unavailable", async () => {
		const first = await setup();
		await first.write.put(target, KEY);
		const otherKeys = await encryptionKey();
		const { repo } = fakeOptions();
		for (const [name, value] of first.rows) await repo.set(name, value);
		const port = createSettingsKeyStore(
			createSettingsAccess(repo, "emdash-assistant", { ...KEY_SECRET_SCHEMA }, otherKeys),
			{ keys: otherKeys },
		);
		const err = await port.resolve(target).catch((e) => e);
		expect(isPortError(err) && err.code).toBe("unavailable");
		expect(err.message).not.toContain(KEY);
	});
});

describe("openai-compatible keys are bound to the base URL origin", () => {
	const saved = { provider: "openai-compatible", endpoint: "https://llm.example.com" } as const;
	const moved = { provider: "openai-compatible", endpoint: "https://attacker.example" } as const;

	test("a changed base URL gets no key and reports none set", async () => {
		const { write, read } = await setup();
		await write.put(saved, KEY);
		expect(await read.resolve(saved)).toEqual({ kind: "api-key", apiKey: KEY });
		expect(await read.resolve(moved)).toEqual({ kind: "none" });
		expect((await write.status(moved)).set).toBe(false);
		expect((await write.status(saved)).set).toBe(true);
	});

	test("a key saved without an endpoint isn't sent to any endpoint", async () => {
		const { write, read } = await setup();
		await write.put({ provider: "openai-compatible" }, KEY);
		expect(await read.resolve(saved)).toEqual({ kind: "none" });
	});

	test("saving again for the new endpoint makes it usable there only", async () => {
		const { write, read } = await setup();
		await write.put(saved, KEY);
		await write.put(moved, `${KEY}-2`);
		expect(await read.resolve(moved)).toEqual({ kind: "api-key", apiKey: `${KEY}-2` });
		expect(await read.resolve(saved)).toEqual({ kind: "none" });
	});
});

describe("names and meta", () => {
	test("setting names", () => {
		expect(keySettingName("google")).toBe("providerKey.google");
		expect(keyMetaSettingName("google")).toBe("providerKeyMeta.google");
		expect(Object.keys(KEY_SECRET_SCHEMA).toSorted()).toEqual([
			"providerKey.anthropic",
			"providerKey.google",
			"providerKey.openai",
			"providerKey.openai-compatible",
		]);
	});

	test("metaStatus ignores malformed values", () => {
		expect(metaStatus(null).set).toBe(false);
		expect(metaStatus({ updatedAt: 1 }).set).toBe(false);
		expect(metaStatus("x").set).toBe(false);
	});
});
