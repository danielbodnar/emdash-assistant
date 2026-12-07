import { describe, expect, test } from "bun:test";
import {
	memoryConfigStore,
	memorySecretPort,
	skillFixture,
	type MemoryConfigInit,
} from "../config/test-fixtures.ts";
import {
	EXTENSION_ROUTES,
	isPortError,
	type ExtensionRouteDeps,
	type ExtensionRouteMethod,
	type ExtensionRouteName,
	type SkillRecord,
} from "../types.ts";
import { skillRoutes } from "./routes.ts";

const STAMP = "2026-12-07T00:00:00.000Z";

const deps = (
	init: MemoryConfigInit = {},
	fetchImpl: typeof fetch = (() =>
		Promise.reject(new Error("no network"))) as unknown as typeof fetch,
) => {
	let next = 0;
	const config = memoryConfigStore(init);
	return {
		config,
		value: {
			config,
			secrets: memorySecretPort(),
			env: {},
			options: {},
			provider: null,
			fetch: fetchImpl,
			now: () => new Date(STAMP),
			newId: () => `new-${++next}`,
			log: { warn: () => undefined },
		} as unknown as ExtensionRouteDeps,
	};
};

const call = (
	d: ExtensionRouteDeps,
	route: ExtensionRouteName,
	input: unknown,
	method: ExtensionRouteMethod = "POST",
) => {
	const handler = skillRoutes[route];
	if (handler === undefined) throw new Error(`no route ${route}`);
	expect(handler.methods).toContain(method);
	return handler.handler(d, input, method);
};

const failure = async (promise: Promise<unknown>) => {
	const error = await promise.then(
		() => null,
		(reason: unknown) => reason,
	);
	if (!isPortError(error)) throw new Error("expected a PortError");
	return { code: error.code, message: error.message };
};

const skillMd = (name: string, description = "How it's written.", body = "Body text.") =>
	`---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;

describe("skills route", () => {
	test("adds a pasted skill, enabled", async () => {
		const { value, config } = deps();
		const summary = await call(value, EXTENSION_ROUTES.skills, {
			skillMd: skillMd("newsletter-voice"),
		});
		expect(summary).toMatchObject({
			id: "new-1",
			name: "newsletter-voice",
			description: "How it's written.",
			enabled: true,
			source: { kind: "paste" },
			filePaths: [],
			bytes: 10,
			createdAt: STAMP,
		});
		expect(summary).not.toHaveProperty("body");
		expect(config.skills.rows.get("new-1")?.body).toBe("Body text.");
	});

	test("lists summaries by name", async () => {
		const { value } = deps({
			skills: [
				skillFixture({ id: "b", name: "zeta" }),
				skillFixture({ id: "a", name: "alpha", files: [{ path: "x.md", content: "abc" }] }),
			],
		});
		const list = (await call(value, EXTENSION_ROUTES.skills, {}, "GET")) as {
			name: string;
			filePaths: string[];
		}[];
		expect(list.map((skill) => skill.name)).toEqual(["alpha", "zeta"]);
		expect(list[0]?.filePaths).toEqual(["x.md"]);
		expect(list[0]).not.toHaveProperty("files");
	});

	test("a missing description fails, naming the field, and stores nothing", async () => {
		const { value, config } = deps();
		const error = await failure(
			call(value, EXTENSION_ROUTES.skills, { skillMd: "---\nname: a\n---\nBody" }),
		);
		expect(error).toEqual({ code: "invalid", message: "The front matter is missing description." });
		expect(config.skills.rows.size).toBe(0);
	});

	test("a YAML tag fails and stores nothing", async () => {
		const { value, config } = deps();
		const error = await failure(
			call(value, EXTENSION_ROUTES.skills, {
				skillMd: "---\nname: a\ndescription: !!js/function x\n---\n",
			}),
		);
		expect(error.code).toBe("invalid");
		expect(config.skills.rows.size).toBe(0);
	});

	test("a name another skill uses is a conflict", async () => {
		const { value } = deps({ skills: [skillFixture()] });
		expect(
			await failure(call(value, EXTENSION_ROUTES.skills, { skillMd: skillMd("newsletter-voice") })),
		).toEqual({ code: "conflict", message: "A skill named newsletter-voice already exists." });
	});

	test("editing keeps files, source and bundle", async () => {
		const stored = skillFixture({
			files: [{ path: "reference/tone.md", content: "Warm." }],
			source: { kind: "github", url: "https://github.com/acme/skills/tree/main/x" },
			bundleId: "bundle-1",
		});
		const { value, config } = deps({ skills: [stored] });
		await call(value, EXTENSION_ROUTES.skills, {
			id: stored.id,
			skillMd: skillMd("newsletter-voice", "Updated.", "New body."),
		});
		const record = config.skills.rows.get(stored.id);
		expect(record).toMatchObject({
			description: "Updated.",
			body: "New body.",
			files: stored.files,
			source: stored.source,
			bundleId: "bundle-1",
			createdAt: stored.createdAt,
			updatedAt: STAMP,
		});
	});

	test("an id and enabled alone toggle the skill", async () => {
		const { value, config } = deps({ skills: [skillFixture()] });
		await call(value, EXTENSION_ROUTES.skills, { id: "skill-1", enabled: false });
		expect(config.skills.rows.get("skill-1")?.enabled).toBe(false);
	});

	test("an unknown id is not found, and a new skill needs skillMd", async () => {
		const { value } = deps();
		expect(
			(await failure(call(value, EXTENSION_ROUTES.skills, { id: "nope", enabled: true }))).code,
		).toBe("not-found");
		expect(await failure(call(value, EXTENSION_ROUTES.skills, { enabled: true }))).toEqual({
			code: "invalid",
			message: "skillMd: Paste a SKILL.md.",
		});
	});

	test("an edit over the total size fails", async () => {
		const files = Array.from({ length: 9 }, (_, index) => ({
			path: `f${index}.md`,
			content: "x".repeat(60_000),
		}));
		const { value } = deps({ skills: [skillFixture({ files })] });
		const error = await failure(
			call(value, EXTENSION_ROUTES.skills, {
				id: "skill-1",
				skillMd: skillMd("newsletter-voice", "d", "y".repeat(10_000)),
			}),
		);
		expect(error).toEqual({
			code: "invalid",
			message: "A skill's text and files can hold at most 512 KiB in total.",
		});
	});
});

describe("skills/get and skills/delete", () => {
	test("get returns the full record", async () => {
		const { value } = deps({ skills: [skillFixture()] });
		const record = (await call(value, EXTENSION_ROUTES.skillsGet, {
			id: "skill-1",
		})) as SkillRecord;
		expect(record.body).toBe("Write warmly and briefly.");
		expect((await failure(call(value, EXTENSION_ROUTES.skillsGet, { id: "x" }))).code).toBe(
			"not-found",
		);
		expect((await failure(call(value, EXTENSION_ROUTES.skillsGet, {}))).code).toBe("invalid");
	});

	test("delete removes the skill", async () => {
		const { value, config } = deps({ skills: [skillFixture()] });
		expect(await call(value, EXTENSION_ROUTES.skillsDelete, { id: "skill-1" })).toEqual({
			deleted: true,
		});
		expect(config.skills.rows.size).toBe(0);
		expect(
			(await failure(call(value, EXTENSION_ROUTES.skillsDelete, { id: "skill-1" }))).code,
		).toBe("not-found");
	});
});

describe("skills/import", () => {
	const API = "https://api.github.com/repos/acme/skills/contents/voice?ref=main";
	const RAW = "https://raw.githubusercontent.com/acme/skills/main/voice/SKILL.md";
	const github = (body: string) =>
		(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url === API) {
				return Response.json([
					{
						name: "SKILL.md",
						path: "voice/SKILL.md",
						type: "file",
						size: body.length,
						download_url: RAW,
					},
				]);
			}
			if (url === RAW) return new Response(body);
			return new Response("Not Found", { status: 404 });
		}) as unknown as typeof fetch;

	test("stores the skill with its GitHub source", async () => {
		const { value, config } = deps({}, github(skillMd("voice")));
		const result = (await call(value, EXTENSION_ROUTES.skillsImport, {
			url: "https://github.com/acme/skills/tree/main/voice",
		})) as { skill: SkillRecord; skipped: string[] };
		expect(result.skill).toMatchObject({
			id: "new-1",
			name: "voice",
			source: { kind: "github", url: "https://github.com/acme/skills/tree/main/voice" },
			enabled: true,
		});
		expect(result.skipped).toEqual([]);
		expect(config.skills.rows.has("new-1")).toBe(true);
	});

	test("a name clash is a conflict and stores nothing new", async () => {
		const { value, config } = deps(
			{ skills: [skillFixture({ name: "voice" })] },
			github(skillMd("voice")),
		);
		expect(
			(
				await failure(
					call(value, EXTENSION_ROUTES.skillsImport, {
						url: "https://github.com/acme/skills/tree/main/voice",
					}),
				)
			).code,
		).toBe("conflict");
		expect(config.skills.rows.size).toBe(1);
	});

	test("another host is refused", async () => {
		const { value } = deps();
		expect(
			(await failure(call(value, EXTENSION_ROUTES.skillsImport, { url: "https://example.com/x" })))
				.code,
		).toBe("invalid");
	});
});
