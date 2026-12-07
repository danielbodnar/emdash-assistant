import { describe, expect, test } from "bun:test";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { approvalConfig, approvalSecret, withoutApprovalTools } from "./approval.ts";

const t = () => tool({ inputSchema: z.object({}), execute: async () => "ok" });
const tools: ToolSet = {
	getEntry: t(),
	draftEntry: t(),
	publishEntry: t(),
	unpublishEntry: t(),
	proposeCodeChange: t(),
};

describe("approvalConfig", () => {
	test("asks for approval on publish, unpublish and code changes only", () => {
		expect(approvalConfig(tools)).toEqual({
			publishEntry: "user-approval",
			unpublishEntry: "user-approval",
			proposeCodeChange: "user-approval",
		});
	});

	test("adds extension tools a source marked for approval", () => {
		expect(
			approvalConfig({ getEntry: t(), mcp_repo_merge: t() }, new Set(["mcp_repo_merge"])),
		).toEqual({ mcp_repo_merge: "user-approval" });
	});

	test("only names tools that are offered", () => {
		expect(approvalConfig({ getEntry: t(), publishEntry: t() })).toEqual({
			publishEntry: "user-approval",
		});
	});
});

describe("withoutApprovalTools", () => {
	test("drops every tool that needs approval", () => {
		expect(Object.keys(withoutApprovalTools(tools))).toEqual(["getEntry", "draftEntry"]);
	});
});

describe("approvalSecret", () => {
	test("accepts a long enough string", () => {
		const secret = "x".repeat(32);
		expect(approvalSecret(secret)).toBe(secret);
	});

	test("refuses missing, short or non-string values", () => {
		expect(approvalSecret(undefined)).toBeNull();
		expect(approvalSecret("short")).toBeNull();
		expect(approvalSecret(123)).toBeNull();
	});
});
