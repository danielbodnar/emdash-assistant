import { describe, expect, test } from "bun:test";
import { isPortError, portError } from "../../types.ts";
import { createContentPort, type McpToolCaller } from "./emdash-port.ts";
import { TRUNCATION_MARKER } from "./map.ts";

type Calls = Array<{ name: string; args: Record<string, unknown> }>;
type Handler = (args: Record<string, unknown>) => unknown;

const ADMIN = "/_emdash/admin";

/** A caller that records calls and answers from a table; unknown tools fail. */
const fakeCaller = (table: Record<string, Handler>, calls: Calls): McpToolCaller => {
	return async (name, args) => {
		calls.push({ name, args });
		const handler = table[name];
		if (!handler) throw portError("unavailable", `no fake for ${name}`);
		return handler(args);
	};
};

const item = (status: string) => ({
	item: { id: "01A", type: "posts", slug: "a", status, data: { title: "A" } },
	_rev: "rev-1",
});

const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);
const names = (calls: Calls) => calls.map((call) => call.name);

describe("draftEntry", () => {
	test("creates with content_create and only collection, data and slug", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller({ content_create: () => item("draft") }, calls),
			ADMIN,
		);
		const draft = await port.draftEntry({ collection: "posts", slug: "a", data: { title: "A" } });
		expect(calls).toEqual([
			{ name: "content_create", args: { collection: "posts", slug: "a", data: { title: "A" } } },
		]);
		expect(draft).toMatchObject({ status: "draft", adminUrl: "/_emdash/admin/content/posts/01A" });
	});

	test("updates a draft with content_update and the rev", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller({ content_get: () => item("draft"), content_update: () => item("draft") }, calls),
			ADMIN,
		);
		await port.draftEntry({ collection: "posts", id: "01A", rev: "rev-1", data: { title: "B" } });
		expect(calls.at(-1)).toEqual({
			name: "content_update",
			args: { collection: "posts", id: "01A", data: { title: "B" }, _rev: "rev-1" },
		});
	});

	test("refuses an update without rev", async () => {
		const calls: Calls = [];
		const port = createContentPort(fakeCaller({}, calls), ADMIN);
		const error = await failure(port.draftEntry({ collection: "posts", id: "01A", data: {} }));
		expect(isPortError(error) && error.code).toBe("invalid");
		expect(calls).toEqual([]);
	});

	test("refuses to edit a live entry when the collection keeps no revisions", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller(
				{
					content_get: () => item("published"),
					schema_get_collection: () => ({ slug: "posts", supports: ["drafts"] }),
				},
				calls,
			),
			ADMIN,
		);
		const error = await failure(
			port.draftEntry({ collection: "posts", id: "01A", rev: "rev-1", data: { title: "B" } }),
		);
		expect(isPortError(error) && error.code).toBe("conflict");
		expect(names(calls)).not.toContain("content_update");
	});

	test("refuses to edit a live entry when the user can't read the schema", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller(
				{
					content_get: () => item("scheduled"),
					schema_get_collection: () => {
						throw portError("forbidden", "Insufficient permissions");
					},
				},
				calls,
			),
			ADMIN,
		);
		const error = await failure(
			port.draftEntry({ collection: "posts", id: "01A", rev: "rev-1", data: { title: "B" } }),
		);
		expect(isPortError(error) && error.code).toBe("conflict");
		expect(names(calls)).not.toContain("content_update");
	});

	test("stages an edit to a live entry when the collection keeps revisions", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller(
				{
					content_get: () => item("published"),
					schema_get_collection: () => ({ slug: "posts", supports: ["drafts", "revisions"] }),
					content_update: () => item("published"),
				},
				calls,
			),
			ADMIN,
		);
		await port.draftEntry({ collection: "posts", id: "01A", rev: "rev-1", data: { title: "B" } });
		const update = calls.find((call) => call.name === "content_update");
		expect(update?.args.status).toBeUndefined();
		expect(update?.args.publishedAt).toBeUndefined();
	});

	test("refuses data that came back shortened from getEntry", async () => {
		const calls: Calls = [];
		const port = createContentPort(fakeCaller({}, calls), ADMIN);
		const error = await failure(
			port.draftEntry({
				collection: "posts",
				data: { body: `start ${TRUNCATION_MARKER} 900 chars]` },
			}),
		);
		expect(isPortError(error) && error.code).toBe("invalid");
		expect(calls).toEqual([]);
	});
});

describe("publish and unpublish", () => {
	const reviewed = { rev: "rev-1", title: "A" };

	test("publish checks the reviewed rev, then publishes exactly that rev", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller(
				{ content_get: () => item("draft"), content_publish: () => item("published") },
				calls,
			),
			ADMIN,
		);
		const published = await port.publish("posts", "01A", reviewed);
		expect(published.status).toBe("published");
		expect(calls).toEqual([
			{ name: "content_get", args: { collection: "posts", id: "01A" } },
			{ name: "content_publish", args: { collection: "posts", id: "01A", _rev: "rev-1" } },
		]);
	});

	test("an entry edited after the approval request isn't published", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller(
				{
					content_get: () => ({ ...item("draft"), _rev: "rev-2" }),
					content_publish: () => item("published"),
				},
				calls,
			),
			ADMIN,
		);
		const error = await failure(port.publish("posts", "01A", reviewed));
		expect(isPortError(error) && error.code).toBe("conflict");
		expect(names(calls)).toEqual(["content_get"]);
	});

	test("a title that doesn't match the entry isn't published", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller(
				{ content_get: () => item("draft"), content_publish: () => item("published") },
				calls,
			),
			ADMIN,
		);
		const error = await failure(port.publish("posts", "01A", { rev: "rev-1", title: "Other" }));
		expect(isPortError(error) && error.code).toBe("conflict");
		expect(names(calls)).toEqual(["content_get"]);
	});

	test("a refusal from EmDash comes back as forbidden", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller(
				{
					content_get: () => item("published"),
					content_unpublish: () => {
						throw portError("forbidden", "Insufficient permissions for this operation");
					},
				},
				calls,
			),
			ADMIN,
		);
		const error = await failure(port.unpublish("posts", "01A"));
		expect(isPortError(error) && error.code).toBe("forbidden");
	});

	test("without a rev (no draft access) publish is refused before writing", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller({ content_get: () => ({ item: item("published").item }) }, calls),
			ADMIN,
		);
		const error = await failure(port.publish("posts", "01A", reviewed));
		expect(isPortError(error) && error.code).toBe("forbidden");
		expect(names(calls)).toEqual(["content_get"]);
	});
});

describe("search", () => {
	const listed = {
		items: [
			{ id: "1", status: "draft", slug: "prayer-night", data: { title: "Prayer night" } },
			{ id: "2", status: "published", slug: "picnic", data: { title: "Picnic" } },
		],
	};

	test("uses EmDash search, scoped to a collection when given", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller(
				{ search: () => ({ items: [{ collection: "posts", id: "9", title: "Prayer" }] }) },
				calls,
			),
			ADMIN,
		);
		const hits = await port.search(" prayer ", { collection: "posts", limit: 5 });
		expect(hits.map((hit) => hit.id)).toEqual(["9"]);
		expect(calls[0]).toEqual({
			name: "search",
			args: { query: "prayer", limit: 5, collections: ["posts"] },
		});
	});

	test("falls back to matching titles when search finds nothing in a collection", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller({ search: () => ({ items: [] }), content_list: () => listed }, calls),
			ADMIN,
		);
		const hits = await port.search("prayer", { collection: "posts" });
		expect(hits.map((hit) => hit.id)).toEqual(["1"]);
	});

	test("falls back when the collection isn't searchable", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller(
				{
					search: () => {
						throw portError("unavailable", "EmDash couldn't complete search.");
					},
					content_list: () => listed,
				},
				calls,
			),
			ADMIN,
		);
		expect((await port.search("picnic", { collection: "posts" })).map((hit) => hit.id)).toEqual([
			"2",
		]);
	});

	test("an empty query lists the newest entries of a collection", async () => {
		const calls: Calls = [];
		const port = createContentPort(fakeCaller({ content_list: () => listed }, calls), ADMIN);
		expect(await port.search("", { collection: "posts", limit: 1 })).toHaveLength(1);
		expect(calls[0]?.args).toMatchObject({
			collection: "posts",
			orderBy: "updatedAt",
			order: "desc",
		});
	});

	test("an empty query without a collection is invalid", async () => {
		const port = createContentPort(fakeCaller({}, []), ADMIN);
		const error = await failure(port.search("  "));
		expect(isPortError(error) && error.code).toBe("invalid");
	});
});

describe("reads", () => {
	test("getEntry asks for Markdown and trims data", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller(
				{
					content_get: () => ({
						item: { id: "01A", status: "draft", data: { body: "z".repeat(10_000) } },
						_rev: "r",
					}),
				},
				calls,
			),
			ADMIN,
		);
		const entry = await port.getEntry("posts", "01A");
		expect(calls[0]?.args).toEqual({ collection: "posts", id: "01A", markdown: true });
		expect(String(entry.data.body)).toContain(TRUNCATION_MARKER);
		expect(entry.rev).toBe("r");
	});

	test("listTerms, listMenus, listCollections and getSchema call the matching tools", async () => {
		const calls: Calls = [];
		const port = createContentPort(
			fakeCaller(
				{
					taxonomy_list_terms: () => ({ items: [{ slug: "prayer", label: "Prayer" }] }),
					menu_list: () => [{ name: "primary", label: "Primary", itemCount: 2 }],
					schema_list_collections: () => ({ items: [{ slug: "posts", label: "Posts" }] }),
					schema_get_collection: () => ({ slug: "posts", label: "Posts", fields: [] }),
				},
				calls,
			),
			ADMIN,
		);
		await port.listTerms("tag");
		await port.listMenus();
		await port.listCollections();
		await port.getSchema("posts");
		expect(calls).toEqual([
			{ name: "taxonomy_list_terms", args: { taxonomy: "tag", limit: 100 } },
			{ name: "menu_list", args: {} },
			{ name: "schema_list_collections", args: {} },
			{ name: "schema_get_collection", args: { slug: "posts" } },
		]);
	});
});
