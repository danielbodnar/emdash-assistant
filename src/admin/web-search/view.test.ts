import { describe, expect, test } from "bun:test";
import {
	webSearchSettingsSchema,
	type WebSearchSettings,
	type WebSearchView,
} from "../../types.ts";
import {
	CALL_COUNT_OPTIONS,
	RESULT_COUNT_OPTIONS,
	parseCount,
	planText,
	searchPlan,
	webSearchViewSchema,
} from "./view.ts";

const unset = { set: false, updatedAt: null };
const keySet = { set: true, updatedAt: "2026-12-06T00:00:00.000Z" };

const settings = (over: Partial<WebSearchSettings> = {}): WebSearchSettings =>
	webSearchSettingsSchema.parse({ enabled: true, ...over });

const view = (
	nativeAvailable: boolean,
	keys: Partial<WebSearchView["keys"]> = {},
): Pick<WebSearchView, "nativeAvailable" | "keys"> => ({
	nativeAvailable,
	keys: { brave: unset, tavily: unset, exa: unset, ...keys },
});

describe("searchPlan", () => {
	test.each([
		["off", settings({ enabled: false }), view(true, { brave: keySet }), "off"],
		["auto, native available", settings(), view(true), "native"],
		["auto, no native, key", settings(), view(false, { brave: keySet }), "api"],
		["auto, no native, no key", settings(), view(false), "none"],
		[
			"native only, unavailable",
			settings({ mode: "native" }),
			view(false, { brave: keySet }),
			"none",
		],
		[
			"api only, key for another API",
			settings({ mode: "api", api: "exa" }),
			view(true, { brave: keySet }),
			"none",
		],
		["api only, key", settings({ mode: "api", api: "exa" }), view(true, { exa: keySet }), "api"],
	] as const)("%s", (_name, s, v, plan) => {
		expect(searchPlan(s, v)).toBe(plan);
	});
});

describe("planText", () => {
	test("names the API in use", () => {
		expect(planText(settings({ api: "tavily" }), view(false, { tavily: keySet }))).toEqual({
			text: "Chats search the web with Tavily.",
			tone: "success",
		});
	});

	test("says what's missing", () => {
		expect(planText(settings(), view(false)).text).toBe(
			"No search: save a Brave Search key, or use a provider with built-in search.",
		);
		expect(planText(settings({ mode: "api" }), view(true)).text).toBe(
			"No search: save a Brave Search key.",
		);
	});
});

describe("counts", () => {
	test("options run 1 to 10", () => {
		expect(RESULT_COUNT_OPTIONS.map((o) => o.value)).toEqual(
			Array.from({ length: 10 }, (_, i) => String(i + 1)),
		);
		expect(CALL_COUNT_OPTIONS).toHaveLength(10);
	});

	test("parseCount clamps", () => {
		expect(parseCount("7", 10)).toBe(7);
		expect(parseCount("70", 10)).toBe(10);
		expect(parseCount("x", 10)).toBe(1);
	});
});

describe("webSearchViewSchema", () => {
	test("parses a view and rejects one with a key value", () => {
		const good = {
			settings: settings(),
			keys: { brave: keySet, tavily: unset, exa: unset },
			nativeAvailable: false,
			browserRendering: true,
		};
		expect(webSearchViewSchema.parse(good)).toEqual(good);
		expect(webSearchViewSchema.safeParse({ ...good, keys: { brave: "k" } }).success).toBe(false);
	});
});
