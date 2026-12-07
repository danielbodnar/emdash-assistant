import { describe, expect, test } from "bun:test";
import { mcpServerFixture } from "../../config/test-fixtures.ts";
import type { McpServerView } from "../../types.ts";
import {
	allowedCount,
	emptyMcpForm,
	firstErrorField,
	formErrors,
	formFromServer,
	keyLine,
	mcpServerListSchema,
	serverSummary,
	setToolPolicy,
	toolRows,
	upsertBody,
} from "./form.ts";

const view = (over: Partial<McpServerView> = {}): McpServerView => ({
	...mcpServerFixture({
		authHeader: "Authorization",
		tools: { search: { allowed: true, readOnly: true } },
	}),
	secret: { set: true, updatedAt: "2026-12-06T00:00:00.000Z" },
	...over,
});

describe("form state", () => {
	test("a saved server round-trips into the upsert body", () => {
		const form = formFromServer(view());
		expect(upsertBody(form)).toEqual({
			id: "srv-1",
			name: "docs",
			url: "https://mcp.example.com/mcp",
			transport: "http",
			enabled: true,
			description: "",
			authHeader: "Authorization",
			tools: { search: { allowed: true, readOnly: true } },
		});
	});

	test("a new server has no id and no auth header", () => {
		const body = upsertBody({
			...emptyMcpForm(),
			name: " docs ",
			url: " https://a.example.com/x ",
		});
		expect(body).not.toHaveProperty("id");
		expect(body).toMatchObject({ name: "docs", url: "https://a.example.com/x", authHeader: null });
	});

	test("the form never holds the key", () => {
		expect(JSON.stringify(formFromServer(view()))).not.toContain("secret");
	});
});

describe("formErrors", () => {
	test("a valid form has none", () => {
		expect(formErrors(formFromServer(view()))).toEqual({});
	});

	test("empty fields ask for a value", () => {
		const errors = formErrors(emptyMcpForm());
		expect(errors.name).toBe("Enter a name.");
		expect(errors.url).toBe("Enter the server's URL.");
		expect(firstErrorField(errors)).toBe("name");
	});

	test("an unsafe URL gets the policy's message", () => {
		const errors = formErrors({ ...emptyMcpForm(), name: "docs", url: "https://localhost/mcp" });
		expect(errors.url).toBe(
			"Use an https URL on a public host, without a username, password or port.",
		);
		expect(firstErrorField(errors)).toBe("url");
	});

	test("a long name says how long it may be", () => {
		const errors = formErrors({
			...formFromServer(view()),
			name: "a".repeat(30),
		});
		expect(errors.name).toBe("Use at most 24 characters.");
	});

	test("a reserved header is refused", () => {
		const errors = formErrors({ ...formFromServer(view()), authHeader: "Cookie" });
		expect(errors.authHeader).toBe("That header can't carry a key.");
	});
});

describe("toolRows", () => {
	const listed = [
		{ name: "search", description: "Search.", readOnlyHint: true },
		{ name: "delete_page", description: "Delete.", readOnlyHint: false },
	];

	test("listed tools carry the saved choice and the server's hint", () => {
		const rows = toolRows(listed, { search: { allowed: true, readOnly: false } });
		expect(rows).toEqual([
			{
				name: "search",
				description: "Search.",
				readOnlyHint: true,
				allowed: true,
				readOnly: false,
				listed: true,
			},
			{
				name: "delete_page",
				description: "Delete.",
				readOnlyHint: false,
				allowed: false,
				readOnly: false,
				listed: true,
			},
		]);
	});

	test("saved choices the server no longer lists are shown as not listed", () => {
		const rows = toolRows(listed, { gone: { allowed: true, readOnly: true } });
		expect(rows.at(-1)).toMatchObject({ name: "gone", listed: false });
	});

	test("before a test, saved choices are shown as they are", () => {
		const rows = toolRows(null, { search: { allowed: true, readOnly: true } });
		expect(rows).toEqual([
			{
				name: "search",
				description: "",
				readOnlyHint: false,
				allowed: true,
				readOnly: true,
				listed: true,
			},
		]);
	});
});

describe("setToolPolicy", () => {
	test("allow, then mark read-only", () => {
		const allowed = setToolPolicy({}, "search", { allowed: true });
		expect(allowed).toEqual({ search: { allowed: true, readOnly: false } });
		expect(setToolPolicy(allowed, "search", { readOnly: true })).toEqual({
			search: { allowed: true, readOnly: true },
		});
	});

	test("a tool that isn't allowed is removed, read-only and all", () => {
		const tools = {
			search: { allowed: true, readOnly: true },
			stats: { allowed: true, readOnly: false },
		};
		expect(setToolPolicy(tools, "search", { allowed: false })).toEqual({
			stats: { allowed: true, readOnly: false },
		});
	});

	test("read-only alone doesn't allow a tool", () => {
		expect(setToolPolicy({}, "search", { readOnly: true })).toEqual({});
	});
});

describe("summaries", () => {
	test("counts allowed tools", () => {
		expect(
			allowedCount({
				a: { allowed: true, readOnly: false },
				b: { allowed: false, readOnly: false },
			}),
		).toBe(1);
		expect(serverSummary(view())).toBe("HTTP · 1 tool allowed");
		expect(serverSummary(view({ transport: "sse", tools: {} }))).toBe("SSE · 0 tools allowed");
	});

	test("key line", () => {
		const server = view();
		expect(keyLine(server, server.secret)).toBe("Authorization: key set");
		expect(keyLine(server, { set: false, updatedAt: null })).toBe("Authorization: no key set");
		expect(keyLine({ authHeader: null }, server.secret)).toBeNull();
	});
});

describe("response schemas", () => {
	test("parse the list route's answer", () => {
		const parsed = mcpServerListSchema.safeParse([view()]);
		expect(parsed.success).toBe(true);
	});
});

describe("toolRows keeps unticked tools", () => {
	test("a tool unticked in this edit keeps its row, unticked", () => {
		const rows = toolRows(null, {}, ["search"]);
		expect(rows).toEqual([
			{
				name: "search",
				description: "",
				readOnlyHint: false,
				allowed: false,
				readOnly: false,
				listed: true,
			},
		]);
	});

	test("kept names aren't repeated", () => {
		const rows = toolRows(
			[{ name: "search", description: "", readOnlyHint: false }],
			{ other: { allowed: true, readOnly: false } },
			["search", "other", "other"],
		);
		expect(rows.map((row) => row.name)).toEqual(["search", "other"]);
	});
});
