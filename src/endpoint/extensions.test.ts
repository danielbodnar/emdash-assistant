import { describe, expect, test } from "bun:test";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { extensionContext } from "../mcp/test-fixtures.ts";
import { emptyContribution, type ToolContribution, type ToolSourceId } from "../types.ts";
import {
	closerFor,
	gatherContributions,
	mergeContributions,
	sourceUnavailableLine,
	withStreamEnd,
} from "./extensions.ts";

const t = () => tool({ inputSchema: z.object({}), execute: async () => "ok" });

const contribution = (
	source: ToolSourceId,
	tools: ToolSet,
	over: Partial<ToolContribution> = {},
): ToolContribution => ({ ...emptyContribution(source), tools, ...over });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("gatherContributions", () => {
	test("keeps source order and replaces a failing source with one prompt line", async () => {
		const warnings: string[] = [];
		const ctx = extensionContext({ log: { warn: (event) => warnings.push(event) } });
		const result = await gatherContributions(
			[
				{ id: "skills", source: async () => contribution("skills", { skill_x: t() }) },
				{
					id: "mcp",
					source: async () => {
						throw new Error("connect refused");
					},
				},
			],
			ctx,
			1_000,
		);
		expect(result.map((c) => c.source)).toEqual(["skills", "mcp"]);
		expect(Object.keys(result[0]?.tools ?? {})).toEqual(["skill_x"]);
		expect(result[1]?.tools).toEqual({});
		expect(result[1]?.instructions).toEqual([sourceUnavailableLine("mcp")]);
		expect(warnings).toEqual(["extension.source-failed"]);
	});

	test("gives up on a slow source at the deadline and closes it when it answers", async () => {
		let closed = 0;
		const slow = async () => {
			await sleep(60);
			return contribution("mcp", { mcp_docs_x: t() }, { close: async () => void (closed += 1) });
		};
		const started = Date.now();
		const result = await gatherContributions(
			[
				{ id: "mcp", source: slow },
				{ id: "web", source: async () => contribution("web", { webSearch: t() }) },
			],
			extensionContext(),
			10,
		);
		expect(Date.now() - started).toBeLessThan(55);
		expect(result[0]?.instructions).toEqual([sourceUnavailableLine("mcp")]);
		expect(Object.keys(result[1]?.tools ?? {})).toEqual(["webSearch"]);
		expect(closed).toBe(0);
		await sleep(80);
		expect(closed).toBe(1);
	});
});

describe("mergeContributions", () => {
	const builtIn: ToolSet = { getEntry: t(), publishEntry: t() };

	test("built-in names win, then the first source", () => {
		const merged = mergeContributions(
			builtIn,
			[
				contribution("mcp", { getEntry: t(), mcp_a_x: t() }),
				contribution("plugins", { mcp_a_x: t(), plugin_y: t() }),
			],
			{ approvalsAvailable: true },
		);
		expect(Object.keys(merged.tools).toSorted()).toEqual(
			["getEntry", "mcp_a_x", "plugin_y", "publishEntry"].toSorted(),
		);
		expect(merged.tools.getEntry).toBe(builtIn.getEntry);
		expect(merged.dropped).toEqual(["getEntry", "mcp_a_x"]);
	});

	test("carries approval marks, and drops approval tools without the secret", () => {
		const sources = [
			contribution(
				"mcp",
				{ mcp_a_write: t(), mcp_a_read: t() },
				{
					approval: new Set(["mcp_a_write"]),
				},
			),
		];
		const withSecret = mergeContributions({}, sources, { approvalsAvailable: true });
		expect([...withSecret.approval]).toEqual(["mcp_a_write"]);
		const without = mergeContributions({}, sources, { approvalsAvailable: false });
		expect(Object.keys(without.tools)).toEqual(["mcp_a_read"]);
		expect([...without.approval]).toEqual([]);
		expect(without.dropped).toEqual(["mcp_a_write"]);
	});

	test("caps extension tools but never built-in ones", () => {
		const merged = mergeContributions(builtIn, [contribution("mcp", { a: t(), b: t(), c: t() })], {
			approvalsAvailable: true,
			max: 2,
		});
		expect(Object.keys(merged.tools)).toEqual(["getEntry", "publishEntry", "a", "b"]);
		expect(merged.dropped).toEqual(["c"]);
	});

	test("joins instructions in source order", () => {
		const merged = mergeContributions(
			{},
			[emptyContribution("bundles", ["one"]), emptyContribution("skills", ["two", "three"])],
			{ approvalsAvailable: true },
		);
		expect(merged.instructions).toEqual(["one", "two", "three"]);
	});
});

describe("closerFor", () => {
	test("closes every contribution once and survives a failing close", async () => {
		let closes = 0;
		let hooks = 0;
		const warnings: string[] = [];
		const close = closerFor(
			[
				contribution("mcp", {}, { close: async () => void (closes += 1) }),
				contribution(
					"plugins",
					{},
					{
						close: async () => {
							throw new Error("boom");
						},
					},
				),
			],
			{ warn: (event) => warnings.push(event) },
			() => void (hooks += 1),
		);
		await Promise.all([close(), close()]);
		await close();
		expect(closes).toBe(1);
		expect(hooks).toBe(1);
		expect(warnings).toEqual(["extension.close-failed"]);
	});

	test("contributions close before the lifetime is aborted", async () => {
		const lifetime = new AbortController();
		const seenAborted: boolean[] = [];
		const close = closerFor(
			[
				contribution(
					"mcp",
					{},
					{
						close: async () => {
							await Promise.resolve();
							seenAborted.push(lifetime.signal.aborted);
						},
					},
				),
			],
			{ warn: () => undefined },
			() => lifetime.abort(),
		);
		await close();
		expect(seenAborted).toEqual([false]);
		expect(lifetime.signal.aborted).toBe(true);
	});
});

const source = (chunks: string[], fail = false) =>
	new ReadableStream<string>({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(chunk);
			if (fail) controller.error(new Error("stream failed"));
			else controller.close();
		},
	});

const drain = async (stream: ReadableStream<string>) => {
	const out: string[] = [];
	const reader = stream.getReader();
	for (;;) {
		const next = await reader.read();
		if (next.done) return out;
		out.push(next.value);
	}
};

describe("withStreamEnd", () => {
	test("passes chunks through and calls done once at the end", async () => {
		let done = 0;
		const out = await drain(withStreamEnd(source(["a", "b"]), () => void (done += 1)));
		expect(out).toEqual(["a", "b"]);
		expect(done).toBe(1);
	});

	test("calls done when the stream fails", async () => {
		let done = 0;
		await expect(drain(withStreamEnd(source(["a"], true), () => void (done += 1)))).rejects.toThrow(
			"stream failed",
		);
		expect(done).toBe(1);
	});

	test("calls done when the client cancels", async () => {
		let done = 0;
		const never = new ReadableStream<string>({ pull: () => new Promise(() => undefined) });
		const stream = withStreamEnd(never, () => void (done += 1));
		await stream.cancel("client gone");
		expect(done).toBe(1);
	});
});
