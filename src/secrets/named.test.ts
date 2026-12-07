import { describe, expect, test } from "bun:test";
import {
	createSettingsAccess,
	encryptPluginSetting,
	isEncryptedPluginSetting,
	resolvePluginEncryptionKeys,
	type OptionsRepository,
} from "emdash";
import {
	PLUGIN_ID,
	isPortError,
	mcpSecretName,
	searchSecretName,
	type SecretName,
} from "../types.ts";
import {
	createSecretPort,
	envelopeOf,
	secretMetaSettingName,
	secretSettingName,
	secretStatusFromMeta,
} from "./named.ts";

const VALUE = "Bearer mcp-token-0123456789";
const PREFIX = `plugin:${PLUGIN_ID}:settings:`;

/** The options table, as a Map, with the methods createSettingsAccess calls. */
const fakeOptions = () => {
	const rows = new Map<string, unknown>();
	const repo = {
		get: async (name: string) => (rows.has(name) ? structuredClone(rows.get(name)) : null),
		set: async (name: string, value: unknown) => {
			rows.set(name, structuredClone(value));
		},
		delete: async (name: string) => rows.delete(name),
		getByPrefix: async (prefix: string) =>
			new Map([...rows].filter(([name]) => name.startsWith(prefix))),
	};
	return { rows, repo: repo as unknown as OptionsRepository };
};

const encryptionKeys = () => {
	const body = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
	return resolvePluginEncryptionKeys({ EMDASH_ENCRYPTION_KEY: `emdash_enc_v1_${body}` });
};

const now = () => new Date("2026-12-06T12:00:00.000Z");

const setup = async () => {
	const keys = await encryptionKeys();
	const { rows, repo } = fakeOptions();
	// What plugin routes get as ctx.settings: nothing declared as a secret.
	const settings = createSettingsAccess(repo, PLUGIN_ID, {}, keys);
	return { rows, keys, repo, secrets: createSecretPort(settings, { keys, now }) };
};

const name = mcpSecretName("srv-1");

const codeOf = async (p: Promise<unknown>) => {
	try {
		await p;
	} catch (error) {
		return isPortError(error) ? error.code : "other";
	}
	return "none";
};

describe("put", () => {
	test("stores the value encrypted, never in plain text", async () => {
		const { rows, secrets } = await setup();
		await secrets.put(name, VALUE);
		const stored = rows.get(`${PREFIX}secret.mcp.srv-1`);
		expect(envelopeOf(stored)).not.toBeNull();
		expect(JSON.stringify([...rows])).not.toContain("mcp-token");
	});

	test("returns status only, never the value", async () => {
		const { secrets } = await setup();
		const status = await secrets.put(name, VALUE);
		expect(status).toEqual({ set: true, updatedAt: "2026-12-06T12:00:00.000Z" });
		expect(JSON.stringify(status)).not.toContain("mcp-token");
	});

	test("replacing a value updates it and its time", async () => {
		const { keys, repo } = await setup();
		const settings = createSettingsAccess(repo, PLUGIN_ID, {}, keys);
		await createSecretPort(settings, { keys, now }).put(name, VALUE);
		const later = createSecretPort(settings, {
			keys,
			now: () => new Date("2026-12-07T08:00:00.000Z"),
		});
		const status = await later.put(name, "Bearer replaced-0123456789");
		expect(status.updatedAt).toBe("2026-12-07T08:00:00.000Z");
		expect(await later.get(name)).toBe("Bearer replaced-0123456789");
	});

	test("an empty value deletes the secret", async () => {
		const { rows, secrets } = await setup();
		await secrets.put(name, VALUE);
		expect(await secrets.put(name, "")).toEqual({ set: false, updatedAt: null });
		expect(rows.size).toBe(0);
	});

	test("without an encryption key nothing is stored", async () => {
		const { rows, repo } = fakeOptions();
		const secrets = createSecretPort(createSettingsAccess(repo, PLUGIN_ID, {}, null), {
			keys: null,
			now,
		});
		expect(await codeOf(secrets.put(name, VALUE))).toBe("unavailable");
		expect(rows.size).toBe(0);
	});
});

describe("status", () => {
	test("reads only the meta setting", async () => {
		const { rows, secrets } = await setup();
		expect(await secrets.status(name)).toEqual({ set: false, updatedAt: null });
		await secrets.put(name, VALUE);
		rows.delete(`${PREFIX}secret.mcp.srv-1`);
		expect(await secrets.status(name)).toEqual({
			set: true,
			updatedAt: "2026-12-06T12:00:00.000Z",
		});
	});

	test("secretStatusFromMeta reads malformed meta as unset", () => {
		expect(secretStatusFromMeta(null)).toEqual({ set: false, updatedAt: null });
		expect(secretStatusFromMeta({ updatedAt: 5 })).toEqual({ set: false, updatedAt: null });
		expect(secretStatusFromMeta({ updatedAt: "t" })).toEqual({ set: true, updatedAt: "t" });
	});
});

describe("get", () => {
	test("decrypts through the route's settings, which declare no secrets", async () => {
		const { secrets } = await setup();
		await secrets.put(searchSecretName("brave"), "brave-key-0123456789");
		expect(await secrets.get(searchSecretName("brave"))).toBe("brave-key-0123456789");
	});

	test("is null when unset", async () => {
		const { secrets } = await setup();
		expect(await secrets.get(name)).toBeNull();
	});

	test("reads a bare envelope too", async () => {
		const { keys, secrets } = await setup();
		const envelope = await encryptPluginSetting(PLUGIN_ID, secretSettingName(name), VALUE, keys);
		const bare = createSecretPort(
			{ get: async () => envelope } as unknown as Parameters<typeof createSecretPort>[0],
			{ keys },
		);
		expect(isEncryptedPluginSetting(envelope)).toBe(true);
		expect(await bare.get(name)).toBe(VALUE);
		expect(await secrets.get(name)).toBeNull();
	});

	test("a value sealed for another secret name can't be read under this one", async () => {
		const { rows, secrets } = await setup();
		await secrets.put(mcpSecretName("other"), VALUE);
		rows.set(`${PREFIX}secret.mcp.srv-1`, rows.get(`${PREFIX}secret.mcp.other`));
		expect(await codeOf(secrets.get(name))).toBe("unavailable");
	});

	test("a key rotated away is unavailable, with a message that carries no value", async () => {
		const { repo, secrets } = await setup();
		await secrets.put(name, VALUE);
		const otherKeys = await encryptionKeys();
		const rotated = createSecretPort(createSettingsAccess(repo, PLUGIN_ID, {}, otherKeys), {
			keys: otherKeys,
		});
		try {
			await rotated.get(name);
			throw new Error("expected a refusal");
		} catch (error) {
			expect(isPortError(error) && error.code).toBe("unavailable");
			expect((error as Error).message).not.toContain("mcp-token");
		}
	});

	test("a stored value that isn't an envelope is unavailable", async () => {
		const { rows, secrets } = await setup();
		rows.set(`${PREFIX}secret.mcp.srv-1`, { sealed: "plain" });
		expect(await codeOf(secrets.get(name))).toBe("unavailable");
	});
});

describe("delete", () => {
	test("clears the value and its meta", async () => {
		const { rows, secrets } = await setup();
		await secrets.put(name, VALUE);
		await secrets.put(searchSecretName("exa"), "exa-key-0123456789");
		await secrets.delete(name);
		expect(rows.has(`${PREFIX}${secretSettingName(name)}`)).toBe(false);
		expect(rows.has(`${PREFIX}${secretMetaSettingName(name)}`)).toBe(false);
		expect(await secrets.status(name)).toEqual({ set: false, updatedAt: null });
		expect(await secrets.get(searchSecretName("exa"))).toBe("exa-key-0123456789");
	});
});

describe("names", () => {
	test("names outside the pattern are refused before any read or write", async () => {
		const { rows, secrets } = await setup();
		const bad = ["provider", "mcp.", "search.google", "mcp.a/b"] as unknown as SecretName[];
		for (const n of bad) {
			expect(await codeOf(secrets.put(n, VALUE))).toBe("invalid");
			expect(await codeOf(secrets.get(n))).toBe("invalid");
			expect(await codeOf(secrets.status(n))).toBe("invalid");
			expect(await codeOf(secrets.delete(n))).toBe("invalid");
		}
		expect(rows.size).toBe(0);
	});
});
