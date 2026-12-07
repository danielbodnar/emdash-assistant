import { describe, expect, test } from "bun:test";
import { memoryConfigStore, memorySecretPort, skillFixture } from "../config/test-fixtures.ts";
import { bundleManifestSchema, isActive, mcpSecretName, portError } from "../types.ts";
import {
	applyInstall,
	clashMessage,
	preparePlan,
	resolveSkills,
	toggleBundle,
	uninstallBundle,
	type BundleDeps,
} from "./apply.ts";
import { fakeResolvers, manifestFixture, skillMd } from "./test-fixtures.ts";

const NOW = new Date("2026-12-07T00:00:00.000Z");

const setup = (config = memoryConfigStore(), resolvers = fakeResolvers()) => {
	let next = 0;
	const warnings: string[] = [];
	const deps: BundleDeps = {
		config,
		secrets: memorySecretPort(),
		fetch: (async () => new Response(null, { status: 500 })) as unknown as typeof fetch,
		now: () => NOW,
		newId: () => `id-${++next}`,
		log: { warn: (event) => warnings.push(event) },
		skills: resolvers,
	};
	return { config, deps, warnings, resolvers };
};

const manifest = (over: Record<string, unknown> = {}) =>
	bundleManifestSchema.parse(manifestFixture(over));

const install = async (deps: BundleDeps, over: Record<string, unknown> = {}) =>
	applyInstall(await preparePlan(manifest(over), { kind: "paste" }, deps), deps);

describe("resolveSkills", () => {
	test("parses inline skills and imports GitHub ones", async () => {
		const { deps, resolvers } = setup();
		const skills = await resolveSkills(manifest(), deps);
		expect(skills.map((s) => s.name)).toEqual(["newsletter-voice", "layout"]);
		expect(skills[0]?.files).toEqual([{ path: "ref/tone.md", content: "Warm." }]);
		expect(skills[1]?.sourceUrl).toBe("https://github.com/example/skills/tree/main/layout");
		expect(resolvers.imported).toHaveLength(1);
	});

	test("names the entry when a skill doesn't parse", async () => {
		const { deps } = setup();
		const promise = resolveSkills(manifest({ skills: [{ skillMd: "no front matter" }] }), deps);
		await expect(promise).rejects.toMatchObject({
			code: "invalid",
			message: expect.stringMatching(/^skills\[0\]: /),
		});
	});

	test("names the entry when a GitHub import fails", async () => {
		const { deps } = setup(memoryConfigStore(), fakeResolvers({ failGitHub: true }));
		await expect(resolveSkills(manifest(), deps)).rejects.toMatchObject({
			code: "not-found",
			message: "skills[1]: No SKILL.md at that URL.",
		});
	});

	test("refuses an inline skill over the total size", async () => {
		const { deps } = setup();
		const big = "x".repeat(60_000);
		const files = Array.from({ length: 9 }, (_, index) => ({ path: `f${index}.md`, content: big }));
		const promise = resolveSkills(manifest({ skills: [{ skillMd: skillMd("big"), files }] }), deps);
		await expect(promise).rejects.toMatchObject({ code: "invalid" });
	});
});

describe("applyInstall", () => {
	test("installs every component tagged with the bundle, record last", async () => {
		const { config, deps } = setup();
		const bundle = await install(deps);
		expect(bundle.name).toBe("newsletter-kit");
		const servers = await config.mcpServers.list({ bundleId: bundle.id });
		const skills = await config.skills.list({ bundleId: bundle.id });
		const presets = await config.presets.list({ bundleId: bundle.id });
		expect(servers.map((s) => s.name)).toEqual(["mailer"]);
		expect(servers[0]?.enabled).toBe(false);
		expect(skills.map((s) => s.name).toSorted()).toEqual(["layout", "newsletter-voice"]);
		expect(presets.map((p) => p.command)).toEqual(["draft-newsletter"]);
		expect(bundle.components.skills).toHaveLength(2);
	});

	test("refuses a clash and changes nothing", async () => {
		const { config, deps } = setup(
			memoryConfigStore({ skills: [skillFixture({ id: "mine", name: "newsletter-voice" })] }),
		);
		const plan = await preparePlan(manifest(), { kind: "paste" }, deps);
		await expect(applyInstall(plan, deps)).rejects.toMatchObject({
			code: "conflict",
			message: expect.stringContaining("skill newsletter-voice already exists outside this bundle"),
		});
		expect(await config.bundles.list()).toEqual([]);
		expect(await config.mcpServers.list()).toEqual([]);
		expect((await config.skills.list()).map((s) => s.id)).toEqual(["mine"]);
	});

	test("rolls back what it wrote when a write fails", async () => {
		const config = memoryConfigStore();
		const failing = {
			...config,
			presets: {
				...config.presets,
				put: async () => {
					throw portError("unavailable", "Storage is down.");
				},
			},
		};
		const { deps, warnings } = setup(failing);
		await expect(install(deps)).rejects.toMatchObject({
			code: "unavailable",
			message: "Storage is down.",
		});
		expect(config.mcpServers.rows.size).toBe(0);
		expect(config.skills.rows.size).toBe(0);
		expect(config.bundles.rows.size).toBe(0);
		expect(warnings).toEqual(["bundles.install.rolled-back"]);
	});

	test("rollback puts replaced records back on an upgrade", async () => {
		const { config, deps } = setup();
		const first = await install(deps);
		const before = await config.skills.list();
		const failing = {
			...config,
			bundles: {
				...config.bundles,
				put: async () => {
					throw new Error("boom");
				},
			},
		};
		const upgrade = { ...deps, config: failing };
		await expect(install(upgrade, { version: "1.1.0" })).rejects.toMatchObject({
			code: "unavailable",
			message: "The bundle couldn't be installed. Nothing was changed.",
		});
		expect(await config.skills.list()).toEqual(before);
		expect((await config.bundles.get(first.id))?.version).toBe("1.0.0");
	});

	test("an upgrade keeps MCP keys and removes dropped components with their secrets", async () => {
		const { config, deps } = setup();
		const first = await install(deps, {
			mcpServers: [
				...manifestFixture().mcpServers,
				{
					name: "legacy",
					url: "https://legacy.example.com/mcp",
					transport: "http",
					authHeader: "X-Key",
				},
			],
		});
		const servers = await config.mcpServers.list();
		const mailer = servers.find((s) => s.name === "mailer");
		const legacy = servers.find((s) => s.name === "legacy");
		if (!mailer || !legacy) throw new Error("missing servers");
		await deps.secrets.put(mcpSecretName(mailer.id), "mailer-key");
		await deps.secrets.put(mcpSecretName(legacy.id), "legacy-key");
		await config.mcpServers.put({ ...mailer, enabled: true });

		const second = await install(deps, { version: "1.1.0" });
		expect(second.id).toBe(first.id);
		expect(second.version).toBe("1.1.0");
		const after = await config.mcpServers.list();
		expect(after.map((s) => s.id)).toEqual([mailer.id]);
		expect(after[0]?.enabled).toBe(true);
		expect(await deps.secrets.get(mcpSecretName(mailer.id))).toBe("mailer-key");
		expect(await deps.secrets.get(mcpSecretName(legacy.id))).toBeNull();
	});
});

describe("toggleBundle", () => {
	test("flips only the bundle record, and components follow through isActive", async () => {
		const { config, deps } = setup();
		const bundle = await install(deps);
		const preset = (await config.presets.list())[0];
		if (!preset) throw new Error("missing preset");
		const off = await toggleBundle(bundle.id, false, deps);
		expect(off.enabled).toBe(false);
		expect(off.updatedAt).toBe(NOW.toISOString());
		expect((await config.presets.list())[0]).toEqual(preset);
		expect(isActive(preset, new Set())).toBe(false);
		expect(isActive(preset, new Set([bundle.id]))).toBe(true);
	});

	test("refuses an unknown id", async () => {
		const { deps } = setup();
		await expect(toggleBundle("nope", true, deps)).rejects.toMatchObject({ code: "not-found" });
	});
});

describe("uninstallBundle", () => {
	test("deletes components, their secrets and the record", async () => {
		const { config, deps } = setup(
			memoryConfigStore({ skills: [skillFixture({ id: "mine", name: "other-skill" })] }),
		);
		const bundle = await install(deps);
		const server = (await config.mcpServers.list())[0];
		if (!server) throw new Error("missing server");
		await deps.secrets.put(mcpSecretName(server.id), "key");
		expect(await uninstallBundle(bundle.id, deps)).toEqual({ id: bundle.id });
		expect(await config.mcpServers.list()).toEqual([]);
		expect(await config.presets.list()).toEqual([]);
		expect((await config.skills.list()).map((s) => s.id)).toEqual(["mine"]);
		expect(await config.bundles.list()).toEqual([]);
		expect(await deps.secrets.status(mcpSecretName(server.id))).toEqual({
			set: false,
			updatedAt: null,
		});
	});

	test("keeps the record when a deletion fails, so it can be retried", async () => {
		const config = memoryConfigStore();
		const { deps } = setup(config);
		const bundle = await install(deps);
		const failing = {
			...config,
			skills: {
				...config.skills,
				delete: async () => {
					throw portError("unavailable", "down");
				},
			},
		};
		await expect(uninstallBundle(bundle.id, { ...deps, config: failing })).rejects.toMatchObject({
			code: "unavailable",
		});
		expect(await config.bundles.get(bundle.id)).not.toBeNull();
	});
});

describe("clashMessage", () => {
	test("names each clash", () => {
		expect(
			clashMessage([
				{ kind: "mcpServers", name: "docs", reason: "taken" },
				{ kind: "presets", name: "go", reason: "duplicate" },
			]),
		).toBe(
			"The bundle can't be installed: MCP server docs already exists outside this bundle; preset go appears twice.",
		);
	});
});
