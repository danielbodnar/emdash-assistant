import { describe, expect, test } from "bun:test";
import { providerSettingsSchema, type Provider, type ProviderSettings } from "../types.ts";
import { nativeAvailable, nativeSearchKind, nativeSearchTool } from "./native.ts";

const settings = (provider: Provider, model: string): ProviderSettings =>
	providerSettingsSchema.parse({
		provider,
		model,
		...(provider === "openai-compatible" ? { baseURL: "https://llm.example.com/v1" } : {}),
	});

/** The provider tool id and args the AI SDK sends, without depending on the Tool type's union. */
const describeTool = (tool: unknown) => {
	const value = tool as { type?: string; id?: string; args?: Record<string, unknown> };
	return { type: value.type, id: value.id, args: value.args };
};

describe("nativeSearchKind", () => {
	test.each([
		["anthropic", "claude-opus-5-5", "anthropic-dynamic"],
		["anthropic", "claude-sonnet-4-6", "anthropic-dynamic"],
		["anthropic", "claude-opus-4-6", "anthropic-dynamic"],
		["anthropic", "claude-sonnet-5", "anthropic-dynamic"],
		["anthropic", "claude-haiku-4-5", "anthropic-basic"],
		["anthropic", "claude-sonnet-4-5-20250929", "anthropic-basic"],
		["anthropic", "claude-haiku-5-5", "anthropic-basic"],
		["anthropic", "claude-3-haiku-20240307", null],
		["openai", "gpt-5", "openai"],
		["openai", "gpt-4.1", "openai"],
		["openai", "gpt-3.5-turbo", null],
		["openai", "gpt-4.1-nano", null],
		["google", "gemini-3.5-flash", "google"],
		["google", "gemini-2.5-flash", null],
		["google", "gemini-unlisted-model", null],
		["workers-ai", "@cf/meta/llama-4-scout-17b-16e-instruct", null],
		["openai-compatible", "gpt-5", null],
	] as const)("%s %s → %s", (provider, model, kind) => {
		expect(nativeSearchKind(settings(provider, model))).toBe(kind);
		expect(nativeAvailable(settings(provider, model))).toBe(kind !== null);
	});
});

describe("nativeSearchTool", () => {
	test("anthropic, newer model: web_search_20260318 limited to the call cap", () => {
		const native = nativeSearchTool(settings("anthropic", "claude-opus-5-5"), {
			maxCallsPerRequest: 3,
		});
		expect(native?.key).toBe("web_search");
		expect(describeTool(native?.tool)).toEqual({
			type: "provider",
			id: "anthropic.web_search_20260318",
			args: { maxUses: 3 },
		});
	});

	test("anthropic, older model: web_search_20250305", () => {
		const native = nativeSearchTool(settings("anthropic", "claude-haiku-4-5"), {
			maxCallsPerRequest: 2,
		});
		expect(describeTool(native?.tool)).toMatchObject({
			id: "anthropic.web_search_20250305",
			args: { maxUses: 2 },
		});
	});

	test("openai: web_search", () => {
		const native = nativeSearchTool(settings("openai", "gpt-5"), { maxCallsPerRequest: 5 });
		expect(native?.key).toBe("web_search");
		expect(describeTool(native?.tool).id).toBe("openai.web_search");
	});

	test("google: google_search", () => {
		const native = nativeSearchTool(settings("google", "gemini-3.5-flash"), {
			maxCallsPerRequest: 5,
		});
		expect(native?.key).toBe("google_search");
		expect(describeTool(native?.tool).id).toBe("google.google_search");
	});

	test("workers-ai: none", () => {
		expect(
			nativeSearchTool(settings("workers-ai", "@cf/openai/gpt-oss-120b"), {
				maxCallsPerRequest: 5,
			}),
		).toBeNull();
	});
});
