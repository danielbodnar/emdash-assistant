import { describe, expect, test } from "bun:test";
import { hasPermission, Role, type User } from "@emdash-cms/auth";
import type { ToolSet } from "ai";
import {
	APPROVAL_REQUIRED,
	portError,
	TOOL_NAMES,
	type ContentPort,
	type EntrySummary,
	type ToolContext,
} from "../../types.ts";
import { contentTools, inputSchemas, toToolError } from "./index.ts";

const summary = (status: EntrySummary["status"]): EntrySummary => ({
	collection: "posts",
	id: "01A",
	slug: "a",
	title: "A",
	status,
	updatedAt: null,
	adminUrl: "/_emdash/admin/content/posts/01A",
});

const refuse = (): never => {
	throw portError("forbidden", "Insufficient permissions for this operation");
};

/**
 * A port with EmDash's publish rule for one role: below author, publish and
 * unpublish are refused. Records what changed.
 */
const fakePort = (role: number) => {
	const log: string[] = [];
	const port: ContentPort = {
		listCollections: async () => [],
		getSchema: async () => ({ slug: "posts", label: "Posts", fields: [] }),
		search: async () => [summary("draft")],
		getEntry: async () => ({ ...summary("draft"), data: {}, rev: "rev-1" }),
		draftEntry: async (input) => {
			log.push(`draft:${input.id ?? "new"}`);
			return summary("draft");
		},
		publish: async () => {
			if (role < Role.AUTHOR) refuse();
			log.push("publish");
			return summary("published");
		},
		unpublish: async () => {
			if (role < Role.AUTHOR) refuse();
			log.push("unpublish");
			return summary("draft");
		},
		listMenus: async () => [],
		listTerms: async () => [],
	};
	return { port, log };
};

const userWith = (role: number): User => ({
	id: "u1",
	email: "u1@example.test",
	name: null,
	avatarUrl: null,
	role: role as User["role"],
	emailVerified: true,
	disabled: false,
	data: null,
	createdAt: new Date(0),
	updatedAt: new Date(0),
});

const context = (role: number, content: ContentPort, can?: ToolContext["can"]): ToolContext => ({
	user: userWith(role),
	content,
	can: can ?? ((permission) => hasPermission({ role: role as User["role"] }, permission)),
	adminBase: "/_emdash/admin",
});

const run = (tools: ToolSet, name: string, input: unknown): Promise<unknown> => {
	const execute = tools[name]?.execute;
	if (!execute) throw new Error(`no tool ${name}`);
	return Promise.resolve(
		execute(input as never, { toolCallId: "call-1", messages: [], context: {} as never }),
	);
};

describe("contentTools offers what the role allows", () => {
	test("an editor gets every content tool", () => {
		const tools = contentTools(context(Role.EDITOR, fakePort(Role.EDITOR).port));
		expect(Object.keys(tools).toSorted()).toEqual(
			[
				"draftEntry",
				"getEntry",
				"getSchema",
				"listCollections",
				"listMenus",
				"listTerms",
				"publishEntry",
				"searchContent",
				"unpublishEntry",
			].toSorted(),
		);
	});

	test("a contributor gets no publish, unpublish or schema tools", () => {
		const tools = contentTools(context(Role.CONTRIBUTOR, fakePort(Role.CONTRIBUTOR).port));
		expect(tools.publishEntry).toBeUndefined();
		expect(tools.unpublishEntry).toBeUndefined();
		expect(tools.listCollections).toBeUndefined();
		expect(tools.draftEntry).toBeDefined();
	});

	test("an author can publish but not read schemas", () => {
		const tools = contentTools(context(Role.AUTHOR, fakePort(Role.AUTHOR).port));
		expect(tools.publishEntry).toBeDefined();
		expect(tools.getSchema).toBeUndefined();
	});

	test("a subscriber gets read tools only", () => {
		const tools = contentTools(context(Role.SUBSCRIBER, fakePort(Role.SUBSCRIBER).port));
		expect(Object.keys(tools).toSorted()).toEqual(
			["getEntry", "listMenus", "listTerms", "searchContent"].toSorted(),
		);
	});

	test("every tool name is in TOOL_NAMES, and publish tools need approval", () => {
		const tools = contentTools(context(Role.ADMIN, fakePort(Role.ADMIN).port));
		for (const name of Object.keys(tools)) {
			expect(TOOL_NAMES as readonly string[]).toContain(name);
		}
		expect(APPROVAL_REQUIRED.has("publishEntry")).toBe(true);
		expect(APPROVAL_REQUIRED.has("unpublishEntry")).toBe(true);
		expect(APPROVAL_REQUIRED.has("draftEntry" as never)).toBe(false);
	});
});

describe("input validation", () => {
	test("publishEntry needs the reviewed rev and title", () => {
		const base = { collection: "posts", id: "01A" };
		expect(inputSchemas.publishEntry.safeParse(base).success).toBe(false);
		expect(inputSchemas.publishEntry.safeParse({ ...base, rev: "r" }).success).toBe(false);
		expect(inputSchemas.publishEntry.safeParse({ ...base, rev: "r", title: "" }).success).toBe(
			true,
		);
	});

	test("draftEntry needs rev with id", () => {
		expect(
			inputSchemas.draftEntry.safeParse({ collection: "posts", id: "01A", data: {} }).success,
		).toBe(false);
		expect(
			inputSchemas.draftEntry.safeParse({ collection: "posts", id: "01A", rev: "r", data: {} })
				.success,
		).toBe(true);
		expect(
			inputSchemas.draftEntry.safeParse({ collection: "posts", data: { title: "x" } }).success,
		).toBe(true);
	});

	test("draftEntry has no status or publish field to set", () => {
		const parsed = inputSchemas.draftEntry.parse({
			collection: "posts",
			data: {},
			status: "published",
			publishedAt: "2026-01-01T00:00:00Z",
		});
		expect("status" in parsed).toBe(false);
		expect("publishedAt" in parsed).toBe(false);
	});

	test("collection slugs and slugs are checked", () => {
		expect(inputSchemas.getEntry.safeParse({ collection: "Posts!", id: "x" }).success).toBe(false);
		expect(inputSchemas.getEntry.safeParse({ collection: "posts", id: "" }).success).toBe(false);
		expect(
			inputSchemas.draftEntry.safeParse({ collection: "posts", slug: "Bad Slug", data: {} })
				.success,
		).toBe(false);
	});

	test("searchContent defaults the query and bounds the limit", () => {
		expect(inputSchemas.searchContent.parse({ collection: "posts" }).query).toBe("");
		expect(inputSchemas.searchContent.safeParse({ query: "x", limit: 0 }).success).toBe(false);
		expect(inputSchemas.searchContent.safeParse({ query: "x", limit: 51 }).success).toBe(false);
	});

	test("listTerms takes a taxonomy name", () => {
		expect(inputSchemas.listTerms.safeParse({ taxonomy: "tag" }).success).toBe(true);
		expect(inputSchemas.listTerms.safeParse({ taxonomy: "../x" }).success).toBe(false);
	});
});

describe("execution", () => {
	test("a contributor-level port refusing publish is a tool error, and nothing is published", async () => {
		const { port, log } = fakePort(Role.CONTRIBUTOR);
		// Offer the tool anyway, to check the port's refusal is what stops it.
		const tools = contentTools(context(Role.CONTRIBUTOR, port, () => true));
		const error = await run(tools, "publishEntry", { collection: "posts", id: "01A" }).catch(
			(caught: unknown) => caught,
		);
		expect(error).toBeInstanceOf(Error);
		expect((error as Error).message).toBe(
			"Permission denied: Insufficient permissions for this operation",
		);
		expect(log).toEqual([]);
	});

	test("draftEntry saves a draft, returns its admin link and doesn't publish", async () => {
		const { port, log } = fakePort(Role.EDITOR);
		const tools = contentTools(context(Role.EDITOR, port));
		const result = (await run(tools, "draftEntry", {
			collection: "posts",
			data: { title: "Event" },
		})) as EntrySummary;
		expect(result.status).toBe("draft");
		expect(result.adminUrl).toBe("/_emdash/admin/content/posts/01A");
		expect(log).toEqual(["draft:new"]);
	});

	test("an author's approved publish goes through", async () => {
		const { port, log } = fakePort(Role.AUTHOR);
		const tools = contentTools(context(Role.AUTHOR, port));
		const result = (await run(tools, "publishEntry", {
			collection: "posts",
			id: "01A",
		})) as EntrySummary;
		expect(result.status).toBe("published");
		expect(log).toEqual(["publish"]);
	});

	test("unexpected errors become a fixed message", async () => {
		const { port } = fakePort(Role.EDITOR);
		const failing: ContentPort = {
			...port,
			getEntry: async () => {
				throw new Error("D1_ERROR: no such column secret_token at offset 12");
			},
		};
		const tools = contentTools(context(Role.EDITOR, failing));
		const error = (await run(tools, "getEntry", { collection: "posts", id: "x" }).catch(
			(caught: unknown) => caught,
		)) as Error;
		expect(error.message).toBe("Unavailable: getEntry failed. Try again later.");
	});

	test("toToolError labels each port code", () => {
		expect(
			toToolError(portError("not-found", "Content item not found: x"), "getEntry").message,
		).toBe("Not found: Content item not found: x");
		expect(toToolError(portError("conflict", "Changed since read"), "draftEntry").message).toBe(
			"Conflict: Changed since read",
		);
	});
});
