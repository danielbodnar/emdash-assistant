import { describe, expect, test } from "bun:test";
import { isPortError } from "../types.ts";
import {
	contentsUrl,
	folderUrl,
	importGitHubSkill,
	isBinaryPath,
	planDownloads,
	parseGitHubSkillUrl,
	type GitHubFolder,
} from "./github.ts";

const SKILL_MD = `---
name: newsletter-voice
description: How the newsletter is written.
---

Read reference/tone.md first.
`;

const API = "https://api.github.com/repos/acme/skills/contents";
const RAW = "https://raw.githubusercontent.com/acme/skills/main/newsletter-voice";

interface ListedFile {
	path: string;
	type?: string;
	size?: number;
	download?: string | null;
}

/** A contents API listing in GitHub's shape, trimmed to the fields read. */
const listing = (entries: readonly ListedFile[]) =>
	entries.map((entry) => ({
		name: entry.path.split("/").at(-1),
		path: entry.path,
		sha: "0000000000000000000000000000000000000000",
		size: entry.size ?? 10,
		url: `${API}/${entry.path}?ref=main`,
		html_url: `https://github.com/acme/skills/blob/main/${entry.path}`,
		git_url: "https://api.github.com/repos/acme/skills/git/blobs/0000",
		download_url:
			entry.download === undefined
				? `https://raw.githubusercontent.com/acme/skills/main/${entry.path}`
				: entry.download,
		type: entry.type ?? "file",
	}));

type Route = () => Response;

const fakeFetch = (routes: Record<string, Route>) => {
	const calls: { url: string; init: RequestInit | undefined }[] = [];
	const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		calls.push({ url, init });
		const route = routes[url];
		return route === undefined ? new Response("Not Found", { status: 404 }) : route();
	}) as typeof fetch;
	return { impl, calls };
};

const json =
	(value: unknown): Route =>
	() =>
		Response.json(value);
const text =
	(value: string | Uint8Array<ArrayBuffer>): Route =>
	() =>
		new Response(value);

const folderRoutes = (): Record<string, Route> => ({
	[`${API}/newsletter-voice?ref=main`]: json(
		listing([
			{ path: "newsletter-voice/SKILL.md", size: SKILL_MD.length },
			{ path: "newsletter-voice/reference", type: "dir", size: 0, download: null },
			{ path: "newsletter-voice/logo.png", size: 4 },
			{ path: "newsletter-voice/vendor", type: "submodule", size: 0, download: null },
		]),
	),
	[`${API}/newsletter-voice/reference?ref=main`]: json(
		listing([
			{ path: "newsletter-voice/reference/tone.md", size: 12 },
			{ path: "newsletter-voice/reference/deeper", type: "dir", size: 0, download: null },
		]),
	),
	[`${RAW}/SKILL.md`]: text(SKILL_MD),
	[`${RAW}/reference/tone.md`]: text("Warm, brief."),
	[`${RAW}/logo.png`]: text(new Uint8Array([0x89, 0x50, 0xff, 0xfe])),
});

const expectPortError = async (promise: Promise<unknown>, code: string, pattern: RegExp) => {
	const error = await promise.then(
		() => null,
		(reason: unknown) => reason,
	);
	expect(isPortError(error)).toBe(true);
	if (isPortError(error)) {
		expect(error.code).toBe(code as typeof error.code);
		expect(error.message).toMatch(pattern);
	}
};

describe("parseGitHubSkillUrl", () => {
	const folder: GitHubFolder = {
		owner: "acme",
		repo: "skills",
		ref: "main",
		path: "newsletter-voice",
	};

	test("reads tree, blob and raw URLs", () => {
		expect(
			parseGitHubSkillUrl("https://github.com/acme/skills/tree/main/newsletter-voice"),
		).toEqual(folder);
		expect(
			parseGitHubSkillUrl("https://github.com/acme/skills/blob/main/newsletter-voice/SKILL.md"),
		).toEqual(folder);
		expect(
			parseGitHubSkillUrl(
				"https://raw.githubusercontent.com/acme/skills/main/newsletter-voice/SKILL.md",
			),
		).toEqual(folder);
		expect(parseGitHubSkillUrl("https://github.com/acme/skills/tree/v1.2")).toEqual({
			...folder,
			ref: "v1.2",
			path: "",
		});
	});

	test("refuses other hosts, schemes, files and traversal", () => {
		for (const url of [
			"https://gitlab.com/acme/skills/tree/main/x",
			"https://api.github.com/repos/acme/skills/contents/x",
			"http://github.com/acme/skills/tree/main/x",
			"https://user:pass@github.com/acme/skills/tree/main/x",
			"https://github.com/acme/skills/blob/main/x/README.md",
			"https://raw.githubusercontent.com/acme/skills/main/x/notes.md",
			"https://github.com/acme/skills/tree/main/x%2F..%2F..%2Fy",
			"https://github.com/acme/skills/tree/main/x/..%5Cy",
			"https://github.com/acme/skills",
			"not a url",
		]) {
			expect(parseGitHubSkillUrl(url)).toBeNull();
		}
	});

	test("builds the source and contents URLs", () => {
		expect(folderUrl(folder)).toBe("https://github.com/acme/skills/tree/main/newsletter-voice");
		expect(contentsUrl(folder)).toBe(`${API}/newsletter-voice?ref=main`);
		expect(contentsUrl({ ...folder, path: "" })).toBe(`${API}?ref=main`);
	});
});

describe("importGitHubSkill", () => {
	test("imports a folder with its reference files", async () => {
		const { impl, calls } = fakeFetch(folderRoutes());
		const skill = await importGitHubSkill(
			"https://github.com/acme/skills/tree/main/newsletter-voice",
			{ fetch: impl },
		);
		expect(skill.name).toBe("newsletter-voice");
		expect(skill.body).toBe("Read reference/tone.md first.");
		expect(skill.files).toEqual([{ path: "reference/tone.md", content: "Warm, brief." }]);
		expect(skill.sourceUrl).toBe("https://github.com/acme/skills/tree/main/newsletter-voice");
		expect(skill.skipped).toEqual(["logo.png", "reference/deeper", "vendor"]);
		for (const call of calls) {
			expect(["api.github.com", "raw.githubusercontent.com"]).toContain(new URL(call.url).hostname);
			expect(call.init?.credentials).toBe("omit");
			const headers = new Headers(call.init?.headers);
			expect(headers.get("authorization")).toBeNull();
			expect(headers.get("user-agent")).toBe("emdash-assistant");
		}
	});

	test("refuses another host without a request", async () => {
		const { impl, calls } = fakeFetch({});
		await expectPortError(
			importGitHubSkill("https://example.com/acme/skills/tree/main/x", { fetch: impl }),
			"invalid",
			/GitHub URL/,
		);
		expect(calls).toHaveLength(0);
	});

	test("reports a folder GitHub doesn't have", async () => {
		const { impl } = fakeFetch({});
		await expectPortError(
			importGitHubSkill("https://github.com/acme/skills/tree/main/missing", { fetch: impl }),
			"not-found",
			/no public folder/,
		);
	});

	test("refuses a folder with too many files before downloading", async () => {
		const files = Array.from({ length: 51 }, (_, index) => ({ path: `x/f${index}.md` }));
		const { impl, calls } = fakeFetch({
			[`${API}/x?ref=main`]: json(listing([{ path: "x/SKILL.md" }, ...files])),
		});
		await expectPortError(
			importGitHubSkill("https://github.com/acme/skills/tree/main/x", { fetch: impl }),
			"invalid",
			/51 files besides SKILL.md\. The limit is 50/,
		);
		expect(calls).toHaveLength(1);
	});

	test("refuses a folder over the total size", async () => {
		const files = Array.from({ length: 9 }, (_, index) => ({
			path: `x/f${index}.md`,
			size: 60_000,
		}));
		const { impl } = fakeFetch({
			[`${API}/x?ref=main`]: json(listing([{ path: "x/SKILL.md" }, ...files])),
		});
		await expectPortError(
			importGitHubSkill("https://github.com/acme/skills/tree/main/x", { fetch: impl }),
			"invalid",
			/limit is 512 KiB in total/,
		);
	});

	test("refuses a file over the per-file size, even when listed small", async () => {
		const { impl } = fakeFetch({
			[`${API}/x?ref=main`]: json(listing([{ path: "x/SKILL.md", size: 100 }])),
			"https://raw.githubusercontent.com/acme/skills/main/x/SKILL.md": text("x".repeat(70_000)),
		});
		await expectPortError(
			importGitHubSkill("https://github.com/acme/skills/tree/main/x", { fetch: impl }),
			"invalid",
			/larger than 64 KiB/,
		);
	});

	test("refuses a download address off raw.githubusercontent.com", async () => {
		const { impl, calls } = fakeFetch({
			[`${API}/x?ref=main`]: json(
				listing([{ path: "x/SKILL.md", download: "https://evil.example.com/SKILL.md" }]),
			),
		});
		await expectPortError(
			importGitHubSkill("https://github.com/acme/skills/tree/main/x", { fetch: impl }),
			"unavailable",
			/download address/,
		);
		expect(calls.map((call) => new URL(call.url).hostname)).toEqual(["api.github.com"]);
	});

	test("refuses a folder without SKILL.md", async () => {
		const { impl } = fakeFetch({
			[`${API}/x?ref=main`]: json(listing([{ path: "x/README.md" }])),
		});
		await expectPortError(
			importGitHubSkill("https://github.com/acme/skills/tree/main/x", { fetch: impl }),
			"invalid",
			/no SKILL\.md/,
		);
	});

	test("passes on SKILL.md parse errors", async () => {
		const { impl } = fakeFetch({
			[`${API}/x?ref=main`]: json(listing([{ path: "x/SKILL.md" }])),
			"https://raw.githubusercontent.com/acme/skills/main/x/SKILL.md":
				text("---\nname: x\n---\nBody"),
		});
		await expectPortError(
			importGitHubSkill("https://github.com/acme/skills/tree/main/x", { fetch: impl }),
			"invalid",
			/missing description/,
		);
	});

	test("reports GitHub's rate limit", async () => {
		const { impl } = fakeFetch({
			[`${API}/x?ref=main`]: () => new Response("rate limited", { status: 403 }),
		});
		await expectPortError(
			importGitHubSkill("https://github.com/acme/skills/tree/main/x", { fetch: impl }),
			"unavailable",
			/refused/,
		);
	});
});

describe("skipping files that don't fit", () => {
	test("a large or binary reference file is skipped and listed, not downloaded", async () => {
		const { impl, calls } = fakeFetch({
			[`${API}/x?ref=main`]: json(
				listing([
					{ path: "x/SKILL.md", size: SKILL_MD.length },
					{ path: "x/notes.md", size: 5 },
					{ path: "x/dataset.csv", size: 200_000 },
					{ path: "x/diagram.PNG", size: 10 },
					{ path: "x/listed-small.md", size: 10 },
				]),
			),
			"https://raw.githubusercontent.com/acme/skills/main/x/SKILL.md": text(SKILL_MD),
			"https://raw.githubusercontent.com/acme/skills/main/x/notes.md": text("Notes"),
			"https://raw.githubusercontent.com/acme/skills/main/x/listed-small.md": text(
				"x".repeat(70_000),
			),
		});
		const skill = await importGitHubSkill("https://github.com/acme/skills/tree/main/x", {
			fetch: impl,
		});
		expect(skill.files).toEqual([{ path: "notes.md", content: "Notes" }]);
		expect(skill.skipped).toEqual(["dataset.csv", "diagram.PNG", "listed-small.md"]);
		const downloaded = calls.map((call) => new URL(call.url).pathname.split("/").at(-1));
		expect(downloaded).not.toContain("dataset.csv");
		expect(downloaded).not.toContain("diagram.PNG");
	});

	test("skipped files don't count toward the total", () => {
		const big = Array.from({ length: 20 }, (_, index) => ({
			path: `f${index}.md`,
			size: 100_000,
			downloadUrl: "https://raw.githubusercontent.com/a/b/main/f.md",
		}));
		const plan = planDownloads([
			{
				path: "SKILL.md",
				size: 10,
				downloadUrl: "https://raw.githubusercontent.com/a/b/main/SKILL.md",
			},
			...big,
		]);
		expect(plan.download.map((file) => file.path)).toEqual(["SKILL.md"]);
		expect(plan.skipped).toHaveLength(20);
	});

	test("a SKILL.md listed over the limit fails the import", () => {
		expect(() =>
			planDownloads([
				{ path: "SKILL.md", size: 70_000, downloadUrl: "https://raw.githubusercontent.com/a" },
			]),
		).toThrow(/larger than 64 KiB/);
	});

	test("isBinaryPath reads the extension only", () => {
		expect(isBinaryPath("assets/logo.svg")).toBe(false);
		expect(isBinaryPath("assets/logo.webp")).toBe(true);
		expect(isBinaryPath(".png")).toBe(false);
	});
});
