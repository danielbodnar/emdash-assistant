import { describe, expect, test } from "bun:test";
import { mcpServerFixture } from "../config/test-fixtures.ts";
import { EXTENSION_LIMITS } from "../types.ts";
import {
	TOOL_DESCRIPTION_MAX,
	hasOfferableTools,
	needsApproval,
	offeredTools,
	toToolInfo,
} from "./policy.ts";

const listed = [{ name: "search" }, { name: "delete_page" }, { name: "stats" }];

describe("offeredTools", () => {
	test("only tools the admin allowed", () => {
		const server = mcpServerFixture({ tools: { search: { allowed: true, readOnly: true } } });
		expect(offeredTools(server, listed).map((tool) => tool.name)).toEqual(["search"]);
	});

	test("nothing is offered by default", () => {
		expect(offeredTools(mcpServerFixture(), listed)).toEqual([]);
	});

	test("an allowed tool the server no longer lists isn't offered", () => {
		const server = mcpServerFixture({ tools: { gone: { allowed: true, readOnly: false } } });
		expect(offeredTools(server, listed)).toEqual([]);
	});

	test("a tool the server adds later isn't offered until allowed", () => {
		const server = mcpServerFixture({ tools: { search: { allowed: true, readOnly: false } } });
		const later = [...listed, { name: "new_tool" }];
		expect(offeredTools(server, later).map((tool) => tool.name)).toEqual(["search"]);
	});

	test("ignores inherited keys", () => {
		expect(
			offeredTools(mcpServerFixture(), [{ name: "constructor" }, { name: "toString" }]),
		).toEqual([]);
	});

	test("caps the tools per server", () => {
		const names = Array.from({ length: 80 }, (_, index) => `tool${index}`);
		const tools = Object.fromEntries(
			names.map((name) => [name, { allowed: true, readOnly: false }]),
		);
		const server = mcpServerFixture({ tools });
		expect(
			offeredTools(
				server,
				names.map((name) => ({ name })),
			),
		).toHaveLength(EXTENSION_LIMITS.mcpToolsPerServer);
	});

	test("a name listed twice is offered once", () => {
		const server = mcpServerFixture({ tools: { search: { allowed: true, readOnly: false } } });
		expect(offeredTools(server, [{ name: "search" }, { name: "search" }])).toHaveLength(1);
	});
});

describe("needsApproval", () => {
	test("every tool needs approval unless the admin marked it read-only", () => {
		expect(needsApproval({ allowed: true, readOnly: false })).toBe(true);
		expect(needsApproval({ allowed: true, readOnly: true })).toBe(false);
	});
});

describe("hasOfferableTools", () => {
	const server = mcpServerFixture({
		tools: {
			search: { allowed: true, readOnly: false },
			stats: { allowed: false, readOnly: true },
		},
	});

	test("with approvals, any allowed tool counts", () => {
		expect(hasOfferableTools(server, true)).toBe(true);
	});

	test("without approvals, only read-only allowed tools count", () => {
		expect(hasOfferableTools(server, false)).toBe(false);
		const readOnly = mcpServerFixture({ tools: { stats: { allowed: true, readOnly: true } } });
		expect(hasOfferableTools(readOnly, false)).toBe(true);
	});
});

describe("toToolInfo", () => {
	test("keeps the server's hint for display and caps the description", () => {
		const info = toToolInfo({
			name: "search",
			description: "d".repeat(5_000),
			annotations: { readOnlyHint: true },
		});
		expect(info.readOnlyHint).toBe(true);
		expect(info.description).toHaveLength(TOOL_DESCRIPTION_MAX);
	});

	test("defaults", () => {
		expect(toToolInfo({ name: "x" })).toEqual({ name: "x", description: "", readOnlyHint: false });
	});
});
