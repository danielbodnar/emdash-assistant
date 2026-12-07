import { describe, expect, test } from "bun:test";
import {
	adminEntryUrl,
	containsTruncation,
	LIMITS,
	toCollectionSchema,
	toCollectionSummaries,
	toEntry,
	toEntrySummaries,
	toMenuSummaries,
	toSearchSummaries,
	toTermSummaries,
	trimData,
	TRUNCATION_MARKER,
} from "./map.ts";

const ADMIN = "/_emdash/admin";

const big = (n: number) => Array.from({ length: 20 }, () => "y".repeat(n));

describe("trimData", () => {
	test("leaves small data alone", () => {
		const data = { title: "Hi", tags: ["a", "b"], meta: { n: 1, ok: true, none: null } };
		expect(trimData(data)).toEqual(data);
	});

	test("shortens long strings and marks them", () => {
		const trimmed = trimData({ body: "x".repeat(LIMITS.stringChars + 500) });
		expect(typeof trimmed.body).toBe("string");
		expect(String(trimmed.body)).toContain(TRUNCATION_MARKER);
		expect(String(trimmed.body).length).toBeLessThan(LIMITS.stringChars + 100);
	});

	test("caps array length and nesting depth", () => {
		const trimmed = trimData({
			list: Array.from({ length: 100 }, (_, index) => index),
			deep: { a: { b: { c: { d: { e: { f: 1 } } } } } },
		});
		expect((trimmed.list as unknown[]).length).toBe(LIMITS.arrayItems + 1);
		expect(JSON.stringify(trimmed.deep)).toContain(TRUNCATION_MARKER);
	});

	test("drops the largest fields to fit the total budget", () => {
		const trimmed = trimData({ title: "Keep me", a: big(3000), b: big(1000), c: big(500) });
		expect(JSON.stringify(trimmed).length).toBeLessThanOrEqual(LIMITS.dataChars);
		expect(trimmed.title).toBe("Keep me");
		expect(String(trimmed.a)).toContain("field omitted");
	});
});

describe("containsTruncation", () => {
	test("finds the marker anywhere", () => {
		expect(containsTruncation({ a: [{ b: `x ${TRUNCATION_MARKER} 3 chars]` }] })).toBe(true);
		expect(containsTruncation({ a: ["plain", 1, null] })).toBe(false);
	});
});

describe("entries", () => {
	const payload = {
		item: {
			id: "01A",
			type: "posts",
			slug: "hello",
			status: "published",
			data: { title: "Hello", body: "Text" },
			updatedAt: "2026-12-01T00:00:00.000Z",
			authorId: "u1",
		},
		_rev: "rev-9",
	};

	test("toEntry maps a content_get payload with rev and admin link", () => {
		expect(toEntry(payload, "posts", ADMIN)).toEqual({
			collection: "posts",
			id: "01A",
			slug: "hello",
			title: "Hello",
			status: "published",
			updatedAt: "2026-12-01T00:00:00.000Z",
			adminUrl: "/_emdash/admin/content/posts/01A",
			data: { title: "Hello", body: "Text" },
			rev: "rev-9",
		});
	});

	test("unknown statuses read as draft, missing rev as null", () => {
		const entry = toEntry({ item: { id: "x", status: "trashed", data: {} } }, "posts", ADMIN);
		expect(entry.status).toBe("draft");
		expect(entry.rev).toBeNull();
		expect(entry.title).toBeNull();
	});

	test("toEntrySummaries reads { items } and caps the list", () => {
		const items = Array.from({ length: 80 }, (_, index) => ({ id: `id${index}`, status: "draft" }));
		expect(toEntrySummaries({ items }, "posts", ADMIN)).toHaveLength(LIMITS.listItems);
		expect(toEntrySummaries({ items }, "posts", ADMIN, 5)).toHaveLength(5);
	});

	test("toSearchSummaries marks hits as published", () => {
		const hits = toSearchSummaries(
			{
				items: [
					{ collection: "posts", id: "01B", slug: "s", title: "T", snippet: "<mark>x</mark>" },
				],
			},
			ADMIN,
		);
		expect(hits).toEqual([
			{
				collection: "posts",
				id: "01B",
				slug: "s",
				title: "T",
				status: "published",
				updatedAt: null,
				adminUrl: "/_emdash/admin/content/posts/01B",
			},
		]);
	});

	test("adminEntryUrl encodes path parts and drops a trailing slash", () => {
		expect(adminEntryUrl("/_emdash/admin/", "posts", "a b")).toBe(
			"/_emdash/admin/content/posts/a%20b",
		);
	});
});

describe("schema, menus and terms", () => {
	test("toCollectionSummaries", () => {
		expect(
			toCollectionSummaries({
				items: [{ slug: "posts", label: "Posts", supports: [] }, { label: "x" }],
			}),
		).toEqual([{ slug: "posts", label: "Posts" }]);
	});

	test("toCollectionSchema keeps slug, label, type and required", () => {
		expect(
			toCollectionSchema({
				slug: "posts",
				label: "Posts",
				fields: [
					{ slug: "title", label: "Title", type: "string", required: true, sortOrder: 0 },
					{ slug: "body", label: "Body", type: "portableText" },
				],
			}),
		).toEqual({
			slug: "posts",
			label: "Posts",
			fields: [
				{ slug: "title", label: "Title", type: "string", required: true },
				{ slug: "body", label: "Body", type: "portableText", required: false },
			],
		});
	});

	test("toMenuSummaries reads a bare array", () => {
		expect(toMenuSummaries([{ id: "m", name: "primary", label: "Primary", itemCount: 4 }])).toEqual(
			[{ name: "primary", label: "Primary", itemCount: 4 }],
		);
	});

	test("toTermSummaries has no counts from EmDash", () => {
		expect(toTermSummaries({ items: [{ id: "t", slug: "prayer", label: "Prayer" }] })).toEqual([
			{ slug: "prayer", label: "Prayer", count: null },
		]);
	});
});
