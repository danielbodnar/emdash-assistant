import { describe, expect, test } from "bun:test";
import { FENCE_PROPERTY, fenceStateOf, markFences, remarkFenceStatus } from "./fence-status.ts";

const codeNode = (start: number, end: number) => ({
	type: "code",
	position: { start: { offset: start }, end: { offset: end } },
});

describe("markFences", () => {
	test("marks open and closed fences from the source", () => {
		const source = "```mermaid\nA\n```\n\n```ts\nconst a";
		const closed = codeNode(0, 16);
		const open = codeNode(18, source.length);
		markFences({ type: "root", children: [closed, open] }, source);
		expect((closed as { data?: { hProperties?: object } }).data?.hProperties).toEqual({
			[FENCE_PROPERTY]: "closed",
		});
		expect((open as { data?: { hProperties?: object } }).data?.hProperties).toEqual({
			[FENCE_PROPERTY]: "open",
		});
	});

	test("keeps existing hProperties", () => {
		const node = { ...codeNode(0, 3), data: { hProperties: { id: "x" } } };
		markFences({ type: "root", children: [node] }, "```");
		expect(node.data.hProperties as Record<string, unknown>).toEqual({
			id: "x",
			[FENCE_PROPERTY]: "open",
		});
	});

	test("a code node without a position counts as closed", () => {
		const node: { type: string; data?: { hProperties?: Record<string, unknown> } } = {
			type: "code",
		};
		remarkFenceStatus()({ type: "root", children: [node] }, { value: "" });
		expect(node.data?.hProperties).toEqual({ [FENCE_PROPERTY]: "closed" });
	});
});

describe("fenceStateOf", () => {
	test("reads the mark from a hast element", () => {
		expect(fenceStateOf({ properties: { [FENCE_PROPERTY]: "open" } })).toBe("open");
		expect(fenceStateOf({ properties: { [FENCE_PROPERTY]: "closed" } })).toBe("closed");
		expect(fenceStateOf({ properties: {} })).toBe("closed");
		expect(fenceStateOf(undefined)).toBe("closed");
	});
});
