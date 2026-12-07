import { describe, expect, test } from "bun:test";
import { bundleManifestSchema } from "../types.ts";
import { DIGEST_PATTERN, contentDigest } from "./digest.ts";
import type { ResolvedSkill } from "./plan.ts";
import { manifestFixture } from "./test-fixtures.ts";

const manifest = (over: Record<string, unknown> = {}) =>
	bundleManifestSchema.parse(manifestFixture({ skills: [], ...over }));

const skill = (body: string): ResolvedSkill => ({
	name: "voice",
	description: "About voice.",
	allowedTools: [],
	body,
	files: [],
	sourceUrl: "https://github.com/example/skills/tree/main/voice",
});

describe("contentDigest", () => {
	test("is stable for the same content", async () => {
		const a = await contentDigest(manifest(), [skill("Body.")]);
		expect(a).toMatch(DIGEST_PATTERN);
		expect(await contentDigest(manifest(), [skill("Body.")])).toBe(a);
	});

	test("changes when the manifest or a resolved skill changes", async () => {
		const base = await contentDigest(manifest(), [skill("Body.")]);
		expect(await contentDigest(manifest({ systemPrompt: "Other." }), [skill("Body.")])).not.toBe(
			base,
		);
		expect(await contentDigest(manifest(), [skill("Changed.")])).not.toBe(base);
	});
});
