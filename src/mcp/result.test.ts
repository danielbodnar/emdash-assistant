import { describe, expect, test } from "bun:test";
import { EXTENSION_LIMITS } from "../types.ts";
import {
	UNTRUSTED_NOTICE,
	capText,
	partText,
	redact,
	resultText,
	toModelOutput,
	toModelResult,
} from "./result.ts";

describe("capText", () => {
	test("short text is unchanged", () => {
		expect(capText("hello", 10)).toBe("hello");
	});

	test("long text is cut with a note", () => {
		const text = capText("x".repeat(50), 10);
		expect(text.startsWith("x".repeat(10))).toBe(true);
		expect(text).toContain("[Cut: the result had 50 characters; only the first 10 are shown.]");
	});

	test("doesn't split a surrogate pair", () => {
		const text = capText(`${"a".repeat(9)}😀tail`, 10);
		expect(text.startsWith("a".repeat(9))).toBe(true);
		expect(text.charAt(9)).toBe("\n");
	});

	test("defaults to the MCP limit", () => {
		const text = capText("y".repeat(EXTENSION_LIMITS.mcpResultChars + 1));
		expect(text).toContain("[Cut:");
	});
});

describe("redact", () => {
	test("replaces each occurrence of a secret", () => {
		expect(redact("key sk-123456 and sk-123456", ["sk-123456"])).toBe(
			"key [redacted] and [redacted]",
		);
	});

	test("ignores very short secrets", () => {
		expect(redact("abc", ["a"])).toBe("abc");
	});
});

describe("resultText", () => {
	test("joins text parts", () => {
		expect(
			resultText({
				content: [
					{ type: "text", text: "one" },
					{ type: "text", text: "two" },
				],
			}),
		).toBe("one\n\ntwo");
	});

	test("placeholders for images, binary resources and unknown parts", () => {
		expect(partText({ type: "image", data: "AAAA", mimeType: "image/png" })).toBe(
			"[image omitted]",
		);
		expect(partText({ type: "resource", resource: { uri: "x", blob: "AAAA" } })).toBe(
			"[binary resource omitted]",
		);
		expect(partText({ type: "resource", resource: { uri: "x", text: "body" } })).toBe("body");
		expect(partText({ type: "resource_link", uri: "https://a.example/x", name: "x" })).toBe(
			"[link: x https://a.example/x]",
		);
		expect(partText({ type: "widget" })).toBe("[widget content omitted]");
	});

	test("structured content and legacy toolResult", () => {
		expect(resultText({ structuredContent: { a: 1 } })).toBe('{"a":1}');
		expect(resultText({ toolResult: [1, 2] })).toBe("[1,2]");
	});
});

describe("toModelResult", () => {
	test("labels the result untrusted and keeps isError", () => {
		const result = toModelResult({ content: [{ type: "text", text: "boom" }], isError: true });
		expect(result).toEqual({ notice: UNTRUSTED_NOTICE, isError: true, content: "boom" });
	});

	test("cuts large results", () => {
		const result = toModelResult(
			{ content: [{ type: "text", text: "z".repeat(100) }] },
			{ max: 20 },
		);
		expect(result.content.startsWith("z".repeat(20))).toBe(true);
		expect(result.content).toContain("[Cut:");
	});

	test("removes the secret before cutting", () => {
		const result = toModelResult(
			{ content: [{ type: "text", text: "token=sk-secret-value" }] },
			{ secrets: ["sk-secret-value"] },
		);
		expect(result.content).toBe("token=[redacted]");
	});
});

describe("toModelOutput", () => {
	test("a failed call goes to the model as an error", () => {
		const output = toModelResult({ isError: true, content: [{ type: "text", text: "no access" }] });
		expect(toModelOutput(output)).toEqual({
			type: "error-text",
			value: `${UNTRUSTED_NOTICE}\n\nno access`,
		});
	});

	test("a successful call goes as text with the untrusted notice", () => {
		const output = toModelResult({ content: [{ type: "text", text: "found" }] });
		expect(toModelOutput(output)).toEqual({ type: "text", value: `${UNTRUSTED_NOTICE}\n\nfound` });
	});

	test("anything else is sent as text", () => {
		expect(toModelOutput({ other: 1 })).toEqual({ type: "text", value: '{"other":1}' });
	});
});
