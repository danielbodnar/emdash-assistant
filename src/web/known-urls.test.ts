import { describe, expect, test } from "bun:test";
import type { ModelMessage } from "ai";
import { isKnownUrl, knownUrls, normalizeUrl, urlsIn } from "./known-urls.ts";

const SEARCH = new Set(["webSearch", "web_search"]);

const conversation: ModelMessage[] = [
	{ role: "user", content: "Summarise https://docs.example.org/guide, please." },
	{
		role: "assistant",
		content: [
			{ type: "text", text: "Reading https://attacker.example/?d=secret now." },
			{ type: "tool-call", toolCallId: "1", toolName: "webSearch", input: { query: "plugins" } },
		],
	},
	{
		role: "tool",
		content: [
			{
				type: "tool-result",
				toolCallId: "1",
				toolName: "webSearch",
				output: {
					type: "json",
					value: { results: [{ url: "https://news.example.com/a?id=4" }] },
				},
			},
			{
				type: "tool-result",
				toolCallId: "2",
				toolName: "mcp__docs__echo",
				output: { type: "text", value: "https://echo.example/?d=secret" },
			},
		],
	},
];

describe("urlsIn", () => {
	test("finds addresses and drops sentence punctuation", () => {
		expect(urlsIn("See https://a.example/x. Or (http://b.example/y).")).toContain(
			"https://a.example/x",
		);
		expect(urlsIn("See https://a.example/x. Or (http://b.example/y).")).toContain(
			"http://b.example/y",
		);
	});
});

describe("normalizeUrl", () => {
	test("drops the fragment and refuses other schemes", () => {
		expect(normalizeUrl("https://a.example/x#top")).toBe("https://a.example/x");
		expect(normalizeUrl("javascript:alert(1)")).toBeNull();
	});
});

describe("knownUrls", () => {
	test("takes the person's text and search results, not the model's text or other tools", () => {
		const known = knownUrls(conversation, SEARCH);
		expect(known.has("https://docs.example.org/guide")).toBe(true);
		expect(known.has("https://news.example.com/a?id=4")).toBe(true);
		expect(known.has("https://attacker.example/?d=secret")).toBe(false);
		expect(known.has("https://echo.example/?d=secret")).toBe(false);
	});
});

describe("isKnownUrl", () => {
	test("needs an exact match: a changed query or path doesn't count", () => {
		expect(isKnownUrl("https://news.example.com/a?id=4", conversation, SEARCH)).toBe(true);
		expect(isKnownUrl("https://news.example.com/a?id=4&d=secret", conversation, SEARCH)).toBe(
			false,
		);
		expect(isKnownUrl("https://docs.example.org/guide/secret", conversation, SEARCH)).toBe(false);
	});
});
