import { describe, expect, test } from "bun:test";
import { bundleFixture } from "../config/test-fixtures.ts";
import { EXTENSION_LIMITS, type ExtensionContext } from "../types.ts";
import { bundleInstructionSource, bundleInstructions } from "./source.ts";

describe("bundleInstructions", () => {
	test("one labelled instruction per enabled bundle with a prompt", () => {
		const lines = bundleInstructions([
			bundleFixture({ id: "a", name: "kit-a", systemPrompt: "  Be brief.  " }),
			bundleFixture({ id: "b", name: "kit-b", systemPrompt: "   " }),
			bundleFixture({ id: "c", name: "kit-c", systemPrompt: "Hidden.", enabled: false }),
		]);
		expect(lines).toEqual(["Instructions from bundle kit-a (installed by an admin):\nBe brief."]);
	});

	test("caps the text", () => {
		const long = "x".repeat(EXTENSION_LIMITS.bundleSystemPromptChars);
		const [line] = bundleInstructions([{ ...bundleFixture(), systemPrompt: `${long}tail` }]);
		expect(line).not.toContain("tail");
	});
});

describe("bundleInstructionSource", () => {
	test("adds instructions and no tools", async () => {
		const ctx = {
			enabledBundles: [bundleFixture({ systemPrompt: "Sign off warmly." })],
		} as unknown as ExtensionContext;
		const contribution = await bundleInstructionSource(ctx);
		expect(contribution.source).toBe("bundles");
		expect(contribution.tools).toEqual({});
		expect(contribution.approval.size).toBe(0);
		expect(contribution.instructions).toEqual([
			"Instructions from bundle newsletter-kit (installed by an admin):\nSign off warmly.",
		]);
		await contribution.close();
	});

	test("a disabled bundle sends nothing", async () => {
		const ctx = { enabledBundles: [] } as unknown as ExtensionContext;
		expect((await bundleInstructionSource(ctx)).instructions).toEqual([]);
	});
});
