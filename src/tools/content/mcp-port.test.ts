/**
 * Contract test: the ContentPort against the installed EmDash MCP handler.
 *
 * Runs EmDash's real route handler, tool registrations and RBAC checks over a
 * migrated in-memory SQLite database. Only the content handlers on
 * locals.emdash are stubs, so the test can see which writes EmDash let
 * through. An EmDash upgrade that moves the route, renames a tool or changes
 * its arguments fails here.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Role, type User } from "@emdash-cms/auth";
import { runMigrations } from "emdash/db";
import { createDialect } from "emdash/db/sqlite";
import { Kysely } from "kysely";
import { isPortError } from "../../types.ts";
import { createMcpContentPort } from "./mcp-port.ts";

type Call = { name: string; args: readonly unknown[] };

const ADMIN = "/_emdash/admin";

const draftItem = {
	id: "01JDRAFT",
	type: "posts",
	slug: "hello",
	status: "draft",
	authorId: "u-contributor",
	data: { title: "Hello", body: "Some text" },
	updatedAt: "2026-12-01T00:00:00.000Z",
};

/** EmDash's internal database type, taken from runMigrations. */
type EmDashDb = Parameters<typeof runMigrations>[0];
type EmDashTables = EmDashDb extends Kysely<infer Tables> ? Tables : never;

let db: EmDashDb;

beforeAll(async () => {
	db = new Kysely<EmDashTables>({ dialect: createDialect({ url: ":memory:" }) });
	await runMigrations(db);
});

afterAll(async () => {
	await db.destroy();
});

const user = (role: number, id: string): User => ({
	id,
	email: `${id}@example.test`,
	name: id,
	avatarUrl: null,
	role: role as User["role"],
	emailVerified: true,
	disabled: false,
	data: null,
	createdAt: new Date(0),
	updatedAt: new Date(0),
});

/** EmDash handlers that record calls and return canned results. */
const handlers = (calls: Call[]) => {
	const record =
		(name: string, result: unknown) =>
		async (...args: unknown[]) => {
			calls.push({ name, args });
			return result;
		};
	const found = { success: true, data: { item: draftItem, _rev: "rev-1" } };
	return {
		db,
		getEnabledPluginMcpTools: async () => [],
		handleContentGet: record("handleContentGet", found),
		handleContentGetForWrite: record("handleContentGetForWrite", found),
		handleContentCreate: record("handleContentCreate", {
			success: true,
			data: { item: { ...draftItem, id: "01JNEW", slug: "new-post" }, _rev: "rev-new" },
		}),
		handleContentUpdate: record("handleContentUpdate", {
			success: true,
			data: { item: { ...draftItem, data: { title: "Changed" } }, _rev: "rev-2" },
			liveContentChanged: false,
		}),
		handleContentPublish: record("handleContentPublish", {
			success: true,
			data: { item: { ...draftItem, status: "published" } },
		}),
		handleContentUnpublish: record("handleContentUnpublish", {
			success: true,
			data: { item: draftItem },
		}),
	};
};

const portFor = (who: User | undefined, calls: Call[]) =>
	createMcpContentPort({
		locals: { emdash: handlers(calls), ...(who ? { user: who } : {}) } as unknown as App.Locals,
		cache: undefined,
		origin: "https://site.example",
		adminBase: ADMIN,
	});

const names = (calls: readonly Call[]) => calls.map((call) => call.name);

describe("createMcpContentPort against emdash 1.7", () => {
	test("getEntry reads through EmDash and returns the rev and admin link", async () => {
		const calls: Call[] = [];
		const entry = await portFor(user(Role.EDITOR, "u-editor"), calls).getEntry("posts", "hello");
		expect(entry).toMatchObject({
			id: "01JDRAFT",
			title: "Hello",
			status: "draft",
			rev: "rev-1",
			adminUrl: "/_emdash/admin/content/posts/01JDRAFT",
			data: { title: "Hello", body: "Some text" },
		});
		expect(names(calls)).toEqual(["handleContentGet"]);
	});

	test("a contributor's publish is refused by EmDash and nothing is published", async () => {
		const calls: Call[] = [];
		const port = portFor(user(Role.CONTRIBUTOR, "u-contributor"), calls);
		const failure = await port
			.publish("posts", "01JDRAFT", { rev: "rev-1", title: "Hello" })
			.catch((error: unknown) => error);
		expect(isPortError(failure)).toBe(true);
		expect(isPortError(failure) && failure.code).toBe("forbidden");
		expect(isPortError(failure) && failure.message).toBe(
			"Insufficient permissions for this operation",
		);
		expect(names(calls)).toEqual(["handleContentGet"]);
	});

	test("an author may publish their own entry", async () => {
		const calls: Call[] = [];
		const port = portFor(user(Role.AUTHOR, "u-contributor"), calls);
		const published = await port.publish("posts", "01JDRAFT", { rev: "rev-1", title: "Hello" });
		expect(published.status).toBe("published");
		const publish = calls.find((call) => call.name === "handleContentPublish");
		expect(publish?.args[2]).toMatchObject({ _rev: "rev-1" });
	});

	test("draftEntry creates a draft without status or publishedAt", async () => {
		const calls: Call[] = [];
		const port = portFor(user(Role.CONTRIBUTOR, "u-contributor"), calls);
		const draft = await port.draftEntry({ collection: "posts", data: { title: "New" } });
		expect(draft).toMatchObject({ id: "01JNEW", status: "draft" });
		expect(draft.adminUrl).toBe("/_emdash/admin/content/posts/01JNEW");
		const create = calls.find((call) => call.name === "handleContentCreate");
		const body = create?.args[1] as Record<string, unknown>;
		expect(body.data).toEqual({ title: "New" });
		expect(body.status).toBeUndefined();
		expect(body.publishedAt).toBeUndefined();
		expect(names(calls)).not.toContain("handleContentPublish");
	});

	test("draftEntry updates a draft with the rev and never publishes", async () => {
		const calls: Call[] = [];
		const port = portFor(user(Role.EDITOR, "u-editor"), calls);
		await port.draftEntry({
			collection: "posts",
			id: "01JDRAFT",
			rev: "rev-1",
			data: { title: "Changed" },
		});
		const update = calls.find((call) => call.name === "handleContentUpdate");
		expect(update?.args[2]).toMatchObject({ _rev: "rev-1", data: { title: "Changed" } });
		expect((update?.args[2] as Record<string, unknown> | undefined)?.status).toBeUndefined();
		expect(names(calls)).not.toContain("handleContentPublish");
		expect(names(calls)).not.toContain("handleContentUnpublish");
	});

	test("without a signed-in user nothing reaches EmDash", async () => {
		const calls: Call[] = [];
		const failure = await portFor(undefined, calls)
			.getEntry("posts", "hello")
			.catch((error: unknown) => error);
		expect(isPortError(failure) && failure.code).toBe("forbidden");
		expect(calls).toEqual([]);
	});
});
