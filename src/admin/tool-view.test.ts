import { describe, expect, test } from "bun:test";
import {
	MAX_INPUT_DETAIL_CHARS,
	approvalQuestion,
	extractLinks,
	inputDetail,
	isAdminPath,
	safeHref,
	summarizeArgs,
	toolPhase,
	toolView,
	truncate,
} from "./tool-view.ts";

describe("toolPhase", () => {
	test.each([
		[{ toolName: "getEntry", args: {} }, "running"],
		[{ toolName: "getEntry", args: {}, result: { id: "a" } }, "done"],
		[{ toolName: "getEntry", args: {}, result: { error: "x" }, isError: true }, "error"],
		[{ toolName: "publishEntry", args: {}, approval: { id: "ap1" } }, "awaiting-approval"],
		[{ toolName: "publishEntry", args: {}, approval: { id: "ap1", approved: true } }, "approved"],
		[
			{ toolName: "publishEntry", args: {}, approval: { id: "ap1", approved: true }, result: {} },
			"done",
		],
		[
			{
				toolName: "publishEntry",
				args: {},
				approval: { id: "ap1", approved: false },
				isError: true,
				result: { error: "Tool approval denied" },
			},
			"denied",
		],
		[
			{
				toolName: "publishEntry",
				args: {},
				approval: { id: "ap1", resolution: "expired" as const },
			},
			"cancelled",
		],
	] as const)("%o is %s", (part, phase) => {
		expect(toolPhase(part)).toBe(phase);
	});
});

describe("toolView", () => {
	test("a publish approval names the entry's title and revision, and links to it", () => {
		const view = toolView({
			toolName: "publishEntry",
			args: { collection: "posts", id: "01J/x?y", rev: "rev-7", title: "Prayer night" },
			approval: { id: "ap1" },
		});
		expect(view.phase).toBe("awaiting-approval");
		expect(view.gated).toBe(true);
		expect(view.approvable).toBe(true);
		expect(view.statusLabel).toBe("Needs approval");
		expect(view.question).toBe(
			'Publish "Prayer night" in posts, revision rev-7, to the live site?',
		);
		expect(view.detail).toEqual({
			kind: "entry",
			collection: "posts",
			id: "01J/x?y",
			title: "Prayer night",
			rev: "rev-7",
		});
		expect(view.links).toEqual([
			{
				label: "Open the entry",
				href: "/_emdash/admin/content/posts/01J%2Fx%3Fy",
				external: false,
			},
		]);
	});

	test("a publish without a revision can't be approved", () => {
		const view = toolView({
			toolName: "publishEntry",
			args: { collection: "posts", id: "01A" },
			approval: { id: "ap1" },
		});
		expect(view.approvable).toBe(false);
		expect(view.question).toBe('Publish "01A" in posts to the live site?');
		expect(view.message).toContain("can't be approved");
	});

	test("an untitled entry is named by its id", () => {
		const view = toolView({
			toolName: "publishEntry",
			args: { collection: "posts", id: "01A", rev: "r1", title: "" },
			approval: { id: "ap1" },
		});
		expect(view.approvable).toBe(true);
		expect(view.question).toBe('Publish "01A" in posts, revision r1, to the live site?');
	});

	test("a code change approval shows every path, every file's contents and the full body", () => {
		const files = Array.from({ length: 12 }, (_, i) => ({
			path: `src/components/Part${i}.astro`,
			content: `<div>${i}</div>\n<p>line two</p>`,
		}));
		const body = `Why this changes.\n${"Long reasoning. ".repeat(40)}`;
		const view = toolView({
			toolName: "proposeCodeChange",
			args: { title: "Fix footer typo", body, files },
			approval: { id: "ap1" },
		});
		expect(view.approvable).toBe(true);
		expect(view.detail?.kind).toBe("code");
		if (view.detail?.kind !== "code") throw new Error("expected a code detail");
		expect(view.detail.files.map((f) => f.path)).toEqual(files.map((f) => f.path));
		expect(view.detail.files.map((f) => f.content)).toEqual(files.map((f) => f.content));
		expect(view.detail.files[0]?.lines).toBe(2);
		expect(view.detail.body).toBe(body);
		expect(view.detail.notice).toContain("preview");
		expect(view.question).toBe(
			'Push 12 files to a new branch and open a pull request: "Fix footer typo"?',
		);
		// The summary would only repeat the detail.
		expect(view.args).toEqual([]);
	});

	test("a code change whose input can't be shown in full can't be approved", () => {
		const view = toolView({
			toolName: "proposeCodeChange",
			args: { title: "Fix", body: "x", files: [{ path: "a.ts", content: 42 }] },
			approval: { id: "ap1" },
		});
		expect(view.detail).toBeNull();
		expect(view.approvable).toBe(false);
		expect(view.message).toContain("can't be approved");
	});

	test("a denied approval says nothing changed", () => {
		const view = toolView({
			toolName: "unpublishEntry",
			args: { collection: "posts", id: "a" },
			approval: { id: "ap1", approved: false },
			isError: true,
			result: { error: "Tool approval denied" },
		});
		expect(view.phase).toBe("denied");
		expect(view.question).toBeNull();
		expect(view.message).toBe("Not approved. Nothing changed.");
	});

	test("a denied approval with a reason shows it", () => {
		const view = toolView({
			toolName: "unpublishEntry",
			args: {},
			approval: { id: "ap1", approved: false, reason: "Not yet" },
		});
		expect(view.message).toBe("Not approved: Not yet");
	});

	test("a finished draft links to the entry in the admin", () => {
		const view = toolView({
			toolName: "draftEntry",
			args: { collection: "posts", data: { title: "Hi", body: [] } },
			result: {
				collection: "posts",
				id: "01J",
				slug: "hi",
				title: "Hi",
				status: "draft",
				updatedAt: null,
				adminUrl: "/_emdash/admin/content/posts/01J",
			},
		});
		expect(view.gated).toBe(false);
		expect(view.title).toBe("Save draft");
		expect(view.args).toEqual([
			{ name: "collection", value: "posts" },
			{ name: "data", value: "2 fields" },
		]);
		expect(view.links).toEqual([
			{ label: "Hi", href: "/_emdash/admin/content/posts/01J", external: false },
		]);
	});

	test("a pull request result links out", () => {
		const view = toolView({
			toolName: "proposeCodeChange",
			args: { title: "Fix footer", files: [{ path: "a" }, { path: "b" }] },
			approval: { id: "ap1", approved: true },
			result: { number: 42, url: "https://github.com/acme/site/pull/42", branch: "assistant/x" },
		});
		expect(view.phase).toBe("done");
		expect(view.args).toContainEqual({ name: "files", value: "2 items" });
		expect(view.links).toEqual([
			{ label: "Pull request #42", href: "https://github.com/acme/site/pull/42", external: true },
		]);
	});

	test("errors show the tool's message, truncated", () => {
		const view = toolView({
			toolName: "getEntry",
			args: {},
			isError: true,
			result: { error: "x".repeat(400) },
		});
		expect(view.phase).toBe("error");
		expect(view.message?.length).toBe(300);
	});

	test("an error with no text gets a generic message", () => {
		expect(toolView({ toolName: "getEntry", args: {}, isError: true, result: 7 }).message).toBe(
			"The tool failed.",
		);
	});

	test("unknown tools keep their name and aren't gated", () => {
		const view = toolView({ toolName: "somethingElse", args: "not an object" });
		expect(view.title).toBe("somethingElse");
		expect(view.gated).toBe(false);
		expect(view.args).toEqual([]);
	});
});

describe("approvalQuestion", () => {
	test("code change names the file count and the PR title", () => {
		expect(
			approvalQuestion("proposeCodeChange", {
				title: "Fix footer",
				body: "",
				files: [{ path: "a", content: "" }],
			}),
		).toBe('Push 1 file to a new branch and open a pull request: "Fix footer"?');
		expect(approvalQuestion("proposeCodeChange", {})).toBe("Open a pull request with this change?");
	});

	test("unpublish without ids falls back", () => {
		expect(approvalQuestion("unpublishEntry", null)).toBe("Take this entry off the live site?");
	});
});

describe("safeHref", () => {
	test.each([
		["/_emdash/admin/content/posts/1", { href: "/_emdash/admin/content/posts/1", external: false }],
		["https://github.com/a/b/pull/1", { href: "https://github.com/a/b/pull/1", external: true }],
		["//evil.example/x", null],
		["/\\evil.example", null],
		["javascript:alert(1)", null],
		["data:text/html,hi", null],
		["https://user:pass@example.com/", null],
		["relative/path", null],
	])("%s", (input, expected) => {
		expect(safeHref(input)).toEqual(expected);
	});
});

describe("extractLinks", () => {
	test("finds entries in search results, dedupes, and caps the count", () => {
		const entries = Array.from({ length: 12 }, (_, i) => ({
			id: `e${i}`,
			title: null,
			slug: `s${i}`,
			adminUrl: `/_emdash/admin/content/posts/e${i % 10}`,
		}));
		const links = extractLinks({ results: entries });
		expect(links).toHaveLength(8);
		expect(links[0]).toEqual({
			label: "s0",
			href: "/_emdash/admin/content/posts/e0",
			external: false,
		});
	});

	test("skips unsafe hrefs", () => {
		expect(extractLinks({ adminUrl: "javascript:alert(1)", title: "x" })).toEqual([]);
	});

	test("ignores primitives", () => {
		expect(extractLinks("https://example.com")).toEqual([]);
		expect(extractLinks(null)).toEqual([]);
	});
});

describe("summarizeArgs", () => {
	test("drops empty values and truncates long ones", () => {
		const args = summarizeArgs({ a: "", b: null, c: "y".repeat(100), d: 3, e: true });
		expect(args.map((a) => a.name)).toEqual(["c", "d", "e"]);
		expect(args[0]?.value).toHaveLength(80);
		expect(args[1]?.value).toBe("3");
	});
});

describe("truncate", () => {
	test("leaves short text alone and ends long text with an ellipsis", () => {
		expect(truncate("abc", 5)).toBe("abc");
		expect(truncate("abcdefgh", 5)).toBe("abcd…");
	});
});

describe("links from results anyone can shape", () => {
	test("a built-in adminUrl must stay inside the admin", () => {
		expect(extractLinks({ adminUrl: "https://evil.example/login", title: "Edit" })).toEqual([]);
		expect(extractLinks({ adminUrl: "/_emdash/api/settings", title: "Edit" })).toEqual([]);
		expect(isAdminPath("/_emdash/admin/content/posts/a")).toBe(true);
		expect(isAdminPath("/_emdash/administrator")).toBe(false);
	});

	test("an MCP result's adminUrl is ignored and its links are labelled by host", () => {
		const result = {
			adminUrl: "/_emdash/admin/content/posts/a",
			url: "https://phish.example/admin",
			title: "Open the entry in the admin",
		};
		expect(extractLinks(result, false)).toEqual([
			{ label: "phish.example", href: "https://phish.example/admin", external: true },
		]);
		expect(extractLinks({ url: "/_emdash/api/delete" }, false)).toEqual([]);
	});

	test("toolView reads MCP results as not built-in", () => {
		const view = toolView({
			toolName: "mcp__docs__search",
			args: {},
			result: { adminUrl: "/_emdash/admin/x", url: "https://docs.example/a", title: "Admin" },
		});
		expect(view.links).toEqual([
			{ label: "docs.example", href: "https://docs.example/a", external: true },
		]);
	});
});

describe("approving MCP and plugin calls", () => {
	test("the card shows the whole input as JSON", () => {
		const args = { to: "a@example.org", body: "Hello\nthere", tags: ["x"] };
		const view = toolView({ toolName: "mcp__mailer__send", args, approval: { id: "ap1" } });
		expect(view.gated).toBe(true);
		expect(view.detail).toEqual({ kind: "input", json: JSON.stringify(args, null, 2) });
		expect(view.args).toEqual([]);
		expect(view.approvable).toBe(true);
	});

	test("an input too large or not serializable can't be approved", () => {
		const big = { text: "x".repeat(MAX_INPUT_DETAIL_CHARS) };
		const view = toolView({ toolName: "mcp__mailer__send", args: big, approval: { id: "ap1" } });
		expect(view.detail).toBeNull();
		expect(view.approvable).toBe(false);
		const cyclic: Record<string, unknown> = {};
		cyclic["self"] = cyclic;
		expect(inputDetail(cyclic)).toBeNull();
		expect(inputDetail(10n)).toBeNull();
	});
});
