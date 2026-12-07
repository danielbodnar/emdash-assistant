import { describe, expect, test } from "bun:test";
import { isPortError } from "../types.ts";
import { createGitHubPort } from "./client.ts";

// Responses trimmed from GitHub REST API answers (api version 2022-11-28).
const SHA = {
	mainHead: "aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11",
	mainTree: "bb22bb22bb22bb22bb22bb22bb22bb22bb22bb22",
	blob1: "cc33cc33cc33cc33cc33cc33cc33cc33cc33cc33",
	blob2: "dd44dd44dd44dd44dd44dd44dd44dd44dd44dd44",
	newTree: "ee55ee55ee55ee55ee55ee55ee55ee55ee55ee55",
	newCommit: "ff66ff66ff66ff66ff66ff66ff66ff66ff66ff66",
	file: "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a",
} as const;

const TOKEN = "ghp_test_token_never_echoed";

const REPO = { id: 1, full_name: "acme/site", private: true, default_branch: "main" };
const ref = (name: string, sha: string) => ({
	ref: `refs/heads/${name}`,
	node_id: "REF_x",
	url: `https://api.github.com/repos/acme/site/git/refs/heads/${name}`,
	object: { sha, type: "commit", url: "https://api.github.com/x" },
});
const b64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

interface Reply {
	status?: number;
	body?: unknown;
	headers?: Record<string, string>;
}

interface Call {
	method: string;
	path: string;
	body: unknown;
	headers: Headers;
}

const fakeGitHub = (routes: Record<string, Reply>) => {
	const calls: Call[] = [];
	const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const url = new URL(String(input));
		const path = `${url.pathname.replace(/^\/repos\/acme\/site/, "")}${url.search}`;
		const method = init?.method ?? "GET";
		const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
		calls.push({ method, path, body, headers: new Headers(init?.headers) });
		const reply = routes[`${method} ${path}`] ?? {
			status: 404,
			body: { message: "Not Found" },
		};
		return new Response(JSON.stringify(reply.body ?? {}), {
			status: reply.status ?? 200,
			headers: { "content-type": "application/json", ...reply.headers },
		});
	};
	return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
};

const port = (
	routes: Record<string, Reply>,
	extra: { maxReadBytes?: number; maxTreeEntries?: number } = {},
) => {
	const gh = fakeGitHub(routes);
	return {
		gh,
		port: createGitHubPort({
			owner: "acme",
			name: "site",
			token: TOKEN,
			fetch: gh.fetch,
			...extra,
		}),
	};
};

const rejection = async (promise: Promise<unknown>) => {
	try {
		await promise;
	} catch (error) {
		if (isPortError(error)) return error;
		throw error;
	}
	throw new Error("expected a rejection");
};

describe("createGitHubPort", () => {
	test("sends the token and API headers, and remembers the default branch", async () => {
		const { gh, port: p } = port({ "GET ": { body: REPO } });
		expect(p.repo).toBe("acme/site");
		expect(await p.defaultBranch()).toBe("main");
		expect(await p.defaultBranch()).toBe("main");
		expect(gh.calls).toHaveLength(1);
		const headers = gh.calls[0]?.headers;
		expect(headers?.get("authorization")).toBe(`Bearer ${TOKEN}`);
		expect(headers?.get("accept")).toBe("application/vnd.github+json");
		expect(headers?.get("x-github-api-version")).toBe("2022-11-28");
		expect(headers?.get("user-agent")).toBe("emdash-assistant");
	});

	describe("readFile", () => {
		test("decodes base64 content", async () => {
			const text = '<footer class="site-footer">\n</footer>\n';
			const { gh, port: p } = port({
				"GET /contents/src/components/Footer.astro?ref=main": {
					body: {
						type: "file",
						name: "Footer.astro",
						path: "src/components/Footer.astro",
						sha: SHA.file,
						size: text.length,
						encoding: "base64",
						content: b64(text),
					},
				},
			});
			expect(await p.readFile("/src/components/Footer.astro", "main")).toEqual({
				content: text,
				sha: SHA.file,
			});
			expect(gh.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
				"GET /contents/src/components/Footer.astro?ref=main",
			]);
		});

		test("refuses directories, large files and binary files", async () => {
			const { port: p } = port(
				{
					"GET /contents/src": { body: [{ type: "file", path: "src/a.ts" }] },
					"GET /contents/big.css": {
						body: { type: "file", sha: SHA.file, size: 2_000_000, encoding: "none", content: "" },
					},
					"GET /contents/mid.css": {
						body: {
							type: "file",
							sha: SHA.file,
							size: 200,
							encoding: "base64",
							content: b64("x".repeat(200)),
						},
					},
					"GET /contents/logo.png": {
						body: {
							type: "file",
							sha: SHA.file,
							size: 4,
							encoding: "base64",
							content: btoa("\u0089PNG"),
						},
					},
				},
				{ maxReadBytes: 100 },
			);
			expect((await rejection(p.readFile("src"))).message).toContain("directory");
			expect((await rejection(p.readFile("big.css"))).message).toContain("too large");
			expect((await rejection(p.readFile("mid.css"))).message).toContain("too large");
			expect((await rejection(p.readFile("logo.png"))).message).toContain("binary");
		});

		test("rejects bad paths without calling GitHub", async () => {
			const { gh, port: p } = port({});
			const e = await rejection(p.readFile("../secrets"));
			expect(e.code).toBe("invalid");
			expect(gh.calls).toHaveLength(0);
		});
	});

	describe("listTree", () => {
		const TREE = {
			sha: SHA.mainTree,
			truncated: false,
			tree: [
				{ path: "README.md", mode: "100644", type: "blob", sha: SHA.blob1, size: 120 },
				{ path: "src", mode: "040000", type: "tree", sha: SHA.blob2 },
				{ path: "src/components", mode: "040000", type: "tree", sha: SHA.blob2 },
				{
					path: "src/components/Footer.astro",
					mode: "100644",
					type: "blob",
					sha: SHA.file,
					size: 512,
				},
				{ path: "src/styles/site.css", mode: "100644", type: "blob", sha: SHA.file, size: 2048 },
				{ path: "vendor/lib", mode: "160000", type: "commit", sha: SHA.blob1 },
			],
		};

		test("lists the default branch recursively, skipping submodules", async () => {
			const { gh, port: p } = port({
				"GET ": { body: REPO },
				"GET /git/trees/main?recursive=1": { body: TREE },
			});
			const entries = await p.listTree();
			expect(entries.map((e) => e.path)).toEqual([
				"README.md",
				"src",
				"src/components",
				"src/components/Footer.astro",
				"src/styles/site.css",
			]);
			expect(entries[0]).toEqual({ path: "README.md", type: "file", size: 120 });
			expect(entries[1]).toEqual({ path: "src", type: "dir", size: null });
			expect(gh.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
				"GET ",
				"GET /git/trees/main?recursive=1",
			]);
		});

		test("filters by path and caps the count", async () => {
			const { port: p } = port(
				{ "GET /git/trees/main?recursive=1": { body: TREE } },
				{ maxTreeEntries: 1 },
			);
			expect(await p.listTree("src/components/", "main")).toEqual([
				{ path: "src/components/Footer.astro", type: "file", size: 512 },
			]);
			expect(await p.listTree("src", "main")).toHaveLength(1);
		});
	});

	describe("createBranch", () => {
		test("points a new ref at the source branch head", async () => {
			const { gh, port: p } = port({
				"GET /git/ref/heads/main": { body: ref("main", SHA.mainHead) },
				"POST /git/refs": { status: 201, body: ref("assistant/x-1234567", SHA.mainHead) },
			});
			expect(await p.createBranch("assistant/x-1234567", "main")).toBe(SHA.mainHead);
			expect(gh.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
				"GET /git/ref/heads/main",
				"POST /git/refs",
			]);
			expect(gh.calls[1]?.body).toEqual({
				ref: "refs/heads/assistant/x-1234567",
				sha: SHA.mainHead,
			});
		});

		test("reports an existing branch as a conflict", async () => {
			const { port: p } = port({
				"GET /git/ref/heads/main": { body: ref("main", SHA.mainHead) },
				"POST /git/refs": { status: 422, body: { message: "Reference already exists" } },
			});
			const e = await rejection(p.createBranch("assistant/x-1234567", "main"));
			expect(e.code).toBe("conflict");
			expect(e.message).toBe("Branch assistant/x-1234567 already exists.");
		});
	});

	describe("commitFiles", () => {
		const routes: Record<string, Reply> = {
			"GET ": { body: REPO },
			"GET /git/ref/heads/assistant/footer-1234567": {
				body: ref("assistant/footer-1234567", SHA.mainHead),
			},
			[`GET /git/commits/${SHA.mainHead}`]: {
				body: { sha: SHA.mainHead, tree: { sha: SHA.mainTree, url: "x" }, parents: [] },
			},
			"POST /git/blobs": { status: 201, body: { sha: SHA.blob1, url: "x" } },
			"POST /git/trees": { status: 201, body: { sha: SHA.newTree, url: "x", tree: [] } },
			"POST /git/commits": {
				status: 201,
				body: { sha: SHA.newCommit, tree: { sha: SHA.newTree } },
			},
			"PATCH /git/refs/heads/assistant/footer-1234567": {
				body: ref("assistant/footer-1234567", SHA.newCommit),
			},
		};

		test("blobs, tree on the head's tree, commit, then moves only the branch", async () => {
			const { gh, port: p } = port(routes);
			const sha = await p.commitFiles("assistant/footer-1234567", "Use a grid footer", [
				{ path: "src/components/Footer.astro", content: "<footer></footer>\n" },
				{ path: "./src/styles/footer.css", content: "footer { display: grid; }\n" },
				{ path: "src/old.css", content: null },
			]);
			expect(sha).toBe(SHA.newCommit);
			expect(gh.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
				"GET ",
				"GET /git/ref/heads/assistant/footer-1234567",
				`GET /git/commits/${SHA.mainHead}`,
				"POST /git/blobs",
				"POST /git/blobs",
				"POST /git/trees",
				"POST /git/commits",
				"PATCH /git/refs/heads/assistant/footer-1234567",
			]);
			expect(gh.calls[3]?.body).toEqual({ content: "<footer></footer>\n", encoding: "utf-8" });
			expect(gh.calls[5]?.body).toEqual({
				base_tree: SHA.mainTree,
				tree: [
					{ path: "src/components/Footer.astro", mode: "100644", type: "blob", sha: SHA.blob1 },
					{ path: "src/styles/footer.css", mode: "100644", type: "blob", sha: SHA.blob1 },
					{ path: "src/old.css", mode: "100644", type: "blob", sha: null },
				],
			});
			expect(gh.calls[6]?.body).toEqual({
				message: "Use a grid footer",
				tree: SHA.newTree,
				parents: [SHA.mainHead],
			});
			expect(gh.calls[7]?.body).toEqual({ sha: SHA.newCommit, force: false });
		});

		test("never commits to the default branch", async () => {
			const { gh, port: p } = port(routes);
			const e = await rejection(p.commitFiles("main", "x", [{ path: "a.txt", content: "a" }]));
			expect(e.code).toBe("forbidden");
			expect(gh.calls.map((c) => c.method)).toEqual(["GET"]);
		});

		test("rejects empty, duplicate and invalid changes before writing", async () => {
			const { gh, port: p } = port(routes);
			expect((await rejection(p.commitFiles("assistant/footer-1234567", "x", []))).code).toBe(
				"invalid",
			);
			expect(
				(
					await rejection(
						p.commitFiles("assistant/footer-1234567", "x", [
							{ path: "a", content: "1" },
							{ path: "./a", content: "2" },
						]),
					)
				).code,
			).toBe("invalid");
			expect(
				(
					await rejection(
						p.commitFiles("assistant/footer-1234567", "x", [{ path: ".git/HEAD", content: "x" }]),
					)
				).code,
			).toBe("invalid");
			expect(gh.calls.filter((c) => c.method !== "GET")).toHaveLength(0);
		});

		test("reports a moved branch as a conflict", async () => {
			const { port: p } = port({
				...routes,
				"PATCH /git/refs/heads/assistant/footer-1234567": {
					status: 422,
					body: { message: "Update is not a fast forward" },
				},
			});
			const e = await rejection(
				p.commitFiles("assistant/footer-1234567", "x", [{ path: "a", content: "1" }]),
			);
			expect(e.code).toBe("conflict");
		});
	});

	describe("openPullRequest", () => {
		test("opens a pull request from the branch", async () => {
			const { gh, port: p } = port({
				"POST /pulls": {
					status: 201,
					body: { number: 42, html_url: "https://github.com/acme/site/pull/42", state: "open" },
				},
			});
			const pr = await p.openPullRequest({
				branch: "assistant/x-1234567",
				base: "main",
				title: "T",
				body: "B",
			});
			expect(pr).toEqual({
				number: 42,
				url: "https://github.com/acme/site/pull/42",
				branch: "assistant/x-1234567",
			});
			expect(gh.calls[0]?.body).toEqual({
				title: "T",
				head: "assistant/x-1234567",
				base: "main",
				body: "B",
			});
		});
	});

	describe("errors", () => {
		test("never include the token or the response body", async () => {
			for (const status of [401, 403, 404, 409, 422, 500]) {
				const { port: p } = port({
					"GET /contents/a.txt": {
						status,
						body: { message: `leak ${TOKEN}`, documentation_url: "x" },
					},
				});
				const e = await rejection(p.readFile("a.txt"));
				expect(e.message).not.toContain(TOKEN);
				expect(e.message).not.toContain("leak");
			}
		});

		test("rate limits, network failures and odd bodies are unavailable", async () => {
			const limited = port({
				"GET ": { status: 403, body: {}, headers: { "x-ratelimit-remaining": "0" } },
			});
			expect((await rejection(limited.port.defaultBranch())).code).toBe("unavailable");

			const odd = port({ "GET ": { body: { something: "else" } } });
			expect((await rejection(odd.port.defaultBranch())).code).toBe("unavailable");

			const down = createGitHubPort({
				owner: "acme",
				name: "site",
				token: TOKEN,
				fetch: (async () => {
					throw new TypeError(`connect failed ${TOKEN}`);
				}) as unknown as typeof fetch,
			});
			const e = await rejection(down.defaultBranch());
			expect(e.code).toBe("unavailable");
			expect(e.message).not.toContain(TOKEN);
		});

		test("a failed default-branch lookup isn't cached", async () => {
			let first = true;
			const p = createGitHubPort({
				owner: "acme",
				name: "site",
				token: TOKEN,
				fetch: (async () => {
					const status = first ? 502 : 200;
					first = false;
					return new Response(JSON.stringify(REPO), { status });
				}) as unknown as typeof fetch,
			});
			expect((await rejection(p.defaultBranch())).code).toBe("unavailable");
			expect(await p.defaultBranch()).toBe("main");
		});
	});
});
