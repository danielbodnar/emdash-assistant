import { describe, expect, test } from "bun:test";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { ContentPort, GitHubPort, ToolContext } from "../types.ts";
import { buildToolsWith } from "./index.ts";

const noop = (description: string) =>
	tool({ description, inputSchema: z.object({}), execute: async () => "ok" });

const ctx = (github?: GitHubPort): ToolContext => ({
	user: {} as ToolContext["user"],
	content: {} as ContentPort,
	...(github ? { github } : {}),
	can: () => true,
	adminBase: "/_emdash/admin",
});

describe("buildToolsWith", () => {
	test("content tools only, without a GitHub port", () => {
		let githubCalls = 0;
		const github = (): ToolSet => {
			githubCalls += 1;
			return { proposeCodeChange: noop("pr") };
		};
		const tools = buildToolsWith({ content: () => ({ getEntry: noop("get") }), github })(ctx());
		expect(Object.keys(tools)).toEqual(["getEntry"]);
		expect(githubCalls).toBe(0);
	});

	test("adds GitHub tools when the port is set", () => {
		const tools = buildToolsWith({
			content: () => ({ getEntry: noop("get") }),
			github: () => ({ proposeCodeChange: noop("pr") }),
		})(ctx({} as GitHubPort));
		expect(Object.keys(tools).toSorted()).toEqual(["getEntry", "proposeCodeChange"]);
	});

	test("refuses duplicate tool names", () => {
		const build = buildToolsWith({
			content: () => ({ getEntry: noop("a") }),
			github: () => ({ getEntry: noop("b") }),
		});
		expect(() => build(ctx({} as GitHubPort))).toThrow('tool "getEntry" is defined twice');
	});
});
