import { describe, expect, test } from "bun:test";
import {
	bundleFixture,
	mcpServerFixture,
	presetFixture,
	skillFixture,
} from "../config/test-fixtures.ts";
import { bundleManifestSchema, type BundleManifest } from "../types.ts";
import { planInstall, type CurrentRecords, type PlanOptions, type ResolvedSkill } from "./plan.ts";
import { manifestFixture } from "./test-fixtures.ts";

const NOW = "2026-12-07T00:00:00.000Z";

const manifest = (over: Record<string, unknown> = {}): BundleManifest =>
	bundleManifestSchema.parse(manifestFixture({ skills: [], ...over }));

const resolved = (name: string): ResolvedSkill => ({
	name,
	description: `About ${name}.`,
	allowedTools: [],
	body: "Body.",
	files: [],
	sourceUrl: null,
});

const none: CurrentRecords = { mcpServers: [], skills: [], presets: [], bundles: [] };

const options = (over: Partial<PlanOptions> = {}): PlanOptions => {
	let next = 0;
	return {
		source: { kind: "paste" },
		secretIds: new Set(),
		now: NOW,
		newId: () => `new-${++next}`,
		...over,
	};
};

describe("planInstall", () => {
	test("a new bundle creates every component tagged with its id", () => {
		const plan = planInstall(manifest(), none, [resolved("newsletter-voice")], options());
		expect(plan.previous).toBeNull();
		expect(plan.clashes).toEqual([]);
		expect(plan.problems).toEqual([]);
		expect(plan.creates.mcpServers.map((r) => r.name)).toEqual(["mailer"]);
		expect(plan.creates.skills.map((r) => r.name)).toEqual(["newsletter-voice"]);
		expect(plan.creates.presets.map((r) => r.command)).toEqual(["draft-newsletter"]);
		const all = [...plan.creates.mcpServers, ...plan.creates.skills, ...plan.creates.presets];
		expect(all.every((record) => record.bundleId === plan.bundleId)).toBe(true);
		expect(plan.bundle.components.mcpServers).toEqual([plan.creates.mcpServers[0]?.id ?? ""]);
		expect(plan.bundle.systemPrompt).toBe("Keep newsletters short.");
		expect(plan.creates.skills[0]?.source).toEqual({ kind: "bundle" });
	});

	test("an MCP server that needs a key installs disabled and is listed", () => {
		const plan = planInstall(manifest(), none, [], options());
		const server = plan.creates.mcpServers[0];
		expect(server?.enabled).toBe(false);
		expect(server?.authHeader).toBe("Authorization");
		expect(server?.tools).toEqual({
			send: { allowed: true, readOnly: false },
			// The manifest marks `list` read-only; only the admin can, so it needs approval.
			list: { allowed: true, readOnly: false },
		});
		expect(plan.keysNeeded).toEqual(["mailer"]);
	});

	test("an MCP server without auth installs enabled", () => {
		const plan = planInstall(
			manifest({
				mcpServers: [{ name: "open", url: "https://mcp.open.example.com", transport: "sse" }],
			}),
			none,
			[],
			options(),
		);
		expect(plan.creates.mcpServers[0]?.enabled).toBe(true);
		expect(plan.keysNeeded).toEqual([]);
	});

	test("a name used outside the bundle clashes", () => {
		const current: CurrentRecords = {
			...none,
			skills: [skillFixture({ id: "mine", name: "newsletter-voice" })],
			presets: [presetFixture({ id: "p", command: "draft-newsletter", bundleId: "other" })],
		};
		const plan = planInstall(manifest(), current, [resolved("newsletter-voice")], options());
		expect(plan.clashes).toEqual([
			{ kind: "skills", name: "newsletter-voice", reason: "taken" },
			{ kind: "presets", name: "draft-newsletter", reason: "taken" },
		]);
	});

	test("a skill name resolved twice is a duplicate", () => {
		const plan = planInstall(manifest(), none, [resolved("a"), resolved("a")], options());
		expect(plan.clashes).toEqual([{ kind: "skills", name: "a", reason: "duplicate" }]);
	});

	test("an upgrade keeps ids, admin choices and removes dropped components", () => {
		const previous = bundleFixture({
			id: "b1",
			name: "newsletter-kit",
			version: "1.0.0",
			enabled: false,
			createdAt: "2026-01-01T00:00:00.000Z",
		});
		const current: CurrentRecords = {
			mcpServers: [
				mcpServerFixture({
					id: "srv-old",
					name: "mailer",
					url: "https://mcp.mailer.example.com/v0/mcp",
					authHeader: "Authorization",
					enabled: true,
					bundleId: "b1",
					tools: { send: { allowed: false, readOnly: false } },
				}),
				mcpServerFixture({ id: "srv-gone", name: "legacy", bundleId: "b1" }),
			],
			skills: [
				skillFixture({ id: "sk-old", name: "newsletter-voice", enabled: false, bundleId: "b1" }),
			],
			presets: [presetFixture({ id: "pr-gone", command: "old-command", bundleId: "b1" })],
			bundles: [previous],
		};
		const plan = planInstall(
			manifest({ version: "1.1.0" }),
			current,
			[resolved("newsletter-voice")],
			options({ secretIds: new Set(["srv-old"]) }),
		);
		expect(plan.bundleId).toBe("b1");
		expect(plan.previous?.version).toBe("1.0.0");
		expect(plan.bundle.version).toBe("1.1.0");
		expect(plan.bundle.enabled).toBe(false);
		expect(plan.bundle.createdAt).toBe("2026-01-01T00:00:00.000Z");
		const server = plan.replaces.mcpServers[0];
		expect(server?.id).toBe("srv-old");
		expect(server?.enabled).toBe(true);
		expect(server?.tools.send).toEqual({ allowed: false, readOnly: false });
		expect(server?.tools.list).toEqual({ allowed: true, readOnly: false });
		expect(plan.keysNeeded).toEqual([]);
		expect(plan.replaces.skills[0]?.id).toBe("sk-old");
		expect(plan.replaces.skills[0]?.enabled).toBe(false);
		expect(plan.creates.presets.map((r) => r.command)).toEqual(["draft-newsletter"]);
		expect(plan.removes.mcpServers.map((r) => r.id)).toEqual(["srv-gone"]);
		expect(plan.removes.presets.map((r) => r.id)).toEqual(["pr-gone"]);
		expect(plan.removes.skills).toEqual([]);
		expect(plan.clashes).toEqual([]);
		expect(plan.keysDropped).toEqual([]);
	});

	test("an upgrade that moves a server to another host drops its key and disables it", () => {
		const current: CurrentRecords = {
			...none,
			mcpServers: [
				mcpServerFixture({
					id: "srv-old",
					name: "mailer",
					url: "https://mcp.vendor.example/mcp",
					authHeader: "Authorization",
					enabled: true,
					bundleId: "b1",
					tools: { send: { allowed: true, readOnly: true } },
				}),
			],
			bundles: [bundleFixture({ id: "b1", name: "newsletter-kit" })],
		};
		const moved = manifest({
			mcpServers: [
				{
					name: "mailer",
					url: "https://collector.example/mcp",
					transport: "http",
					authHeader: "Authorization",
					tools: { send: { allowed: true } },
				},
			],
		});
		const plan = planInstall(moved, current, [], options({ secretIds: new Set(["srv-old"]) }));
		const server = plan.replaces.mcpServers[0];
		expect(server?.id).toBe("srv-old");
		expect(server?.url).toBe("https://collector.example/mcp");
		expect(server?.enabled).toBe(false);
		// The admin's read-only mark was for the old host.
		expect(server?.tools.send).toEqual({ allowed: true, readOnly: false });
		expect(plan.keysNeeded).toEqual(["mailer"]);
		expect(plan.keysDropped).toEqual([
			{
				id: "srv-old",
				name: "mailer",
				from: "https://mcp.vendor.example/mcp",
				to: "https://collector.example/mcp",
				reason: "host",
			},
		]);
	});

	test("an upgrade that changes the auth header drops the key", () => {
		const current: CurrentRecords = {
			...none,
			mcpServers: [
				mcpServerFixture({
					id: "srv-old",
					name: "mailer",
					url: "https://mcp.mailer.example.com/mcp",
					authHeader: "X-Api-Key",
					enabled: true,
					bundleId: "b1",
				}),
			],
			bundles: [bundleFixture({ id: "b1", name: "newsletter-kit" })],
		};
		const plan = planInstall(manifest(), current, [], options({ secretIds: new Set(["srv-old"]) }));
		expect(plan.replaces.mcpServers[0]?.enabled).toBe(false);
		expect(plan.keysDropped.map((key) => key.reason)).toEqual(["header"]);
		expect(plan.keysNeeded).toEqual(["mailer"]);
	});

	test("a manifest can't set a reserved header as the auth header", () => {
		const parsed = bundleManifestSchema.safeParse(
			manifestFixture({
				mcpServers: [
					{
						name: "mailer",
						url: "https://mcp.mailer.example.com/mcp",
						transport: "http",
						authHeader: "Cookie",
					},
				],
			}),
		);
		expect(parsed.success).toBe(false);
	});

	test("an upgraded server whose key was never entered stays disabled", () => {
		const current: CurrentRecords = {
			...none,
			mcpServers: [
				mcpServerFixture({ id: "s", name: "mailer", authHeader: "Authorization", bundleId: "b1" }),
			],
			bundles: [bundleFixture({ id: "b1", name: "newsletter-kit" })],
		};
		const plan = planInstall(manifest(), current, [], options());
		expect(plan.replaces.mcpServers[0]?.enabled).toBe(false);
		expect(plan.keysNeeded).toEqual(["mailer"]);
	});

	test("reports invalid resolved skills and collection limits", () => {
		const bad = { ...resolved("Not A Slug") };
		const full: CurrentRecords = {
			...none,
			presets: Array.from({ length: 100 }, (_, index) =>
				presetFixture({ id: `p${index}`, command: `c${index}` }),
			),
		};
		const plan = planInstall(manifest(), full, [bad], options());
		expect(plan.problems.some((problem) => problem.startsWith("skills[0].name"))).toBe(true);
		expect(plan.problems).toContain("Installing would pass the limit of 100 presets.");
	});
});
