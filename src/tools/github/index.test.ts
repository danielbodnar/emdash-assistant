import { describe, expect, test } from "bun:test";
import type { ToolSet } from "ai";
import { createGitHubPort } from "../../github/client.ts";
import {
	type ContentPort,
	type GitHubPort,
	type Permission,
	type PortError,
	type ToolContext,
	type User,
	isPortError,
	portError,
} from "../../types.ts";
import { GITHUB_TOOL_NAMES, checkProposal, githubTools, pullRequestBody } from "./index.ts";

const MAIN_HEAD = "aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11";
const MAIN_TREE = "bb22bb22bb22bb22bb22bb22bb22bb22bb22bb22";

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A small stateful GitHub: refs, blobs and commits, enough for a proposal. */
const fakeRepo = () => {
	const refs = new Map<string, string>([["main", MAIN_HEAD]]);
	const commits = new Map<string, string>([[MAIN_HEAD, MAIN_TREE]]);
	const calls: { method: string; path: string; body: Record<string, unknown> | undefined }[] = [];
	const pulls = new Set<string>();
	let n = 0;
	const sha = () => (++n).toString(16).padStart(40, "0");

	const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const url = new URL(String(input));
		const path = `${url.pathname.replace(/^\/repos\/acme\/site/, "")}${url.search}`;
		const method = init?.method ?? "GET";
		const body =
			typeof init?.body === "string"
				? (JSON.parse(init.body) as Record<string, unknown>)
				: undefined;
		calls.push({ method, path, body });

		if (method === "GET" && path === "") return json({ default_branch: "main" });
		const refMatch = /^\/git\/refs?\/heads\/(.+)$/.exec(path);
		if (refMatch) {
			const name = decodeURIComponent(refMatch[1] ?? "");
			const head = refs.get(name);
			if (head === undefined) return json({ message: "Not Found" }, 404);
			if (method === "GET")
				return json({ ref: `refs/heads/${name}`, object: { sha: head, type: "commit" } });
			if (method === "PATCH") {
				refs.set(name, String(body?.sha));
				return json({ ref: `refs/heads/${name}`, object: { sha: body?.sha } });
			}
		}
		if (method === "POST" && path === "/git/refs") {
			const name = String(body?.ref).replace(/^refs\/heads\//, "");
			if (refs.has(name)) return json({ message: "Reference already exists" }, 422);
			refs.set(name, String(body?.sha));
			return json({ ref: body?.ref, object: { sha: body?.sha } }, 201);
		}
		const commitMatch = /^\/git\/commits\/([0-9a-f]+)$/.exec(path);
		if (method === "GET" && commitMatch) {
			const tree = commits.get(commitMatch[1] ?? "");
			return tree ? json({ sha: commitMatch[1], tree: { sha: tree } }) : json({}, 404);
		}
		if (method === "POST" && path === "/git/blobs") return json({ sha: sha() }, 201);
		if (method === "POST" && path === "/git/trees") return json({ sha: sha() }, 201);
		if (method === "POST" && path === "/git/commits") {
			const s = sha();
			commits.set(s, String(body?.tree));
			return json({ sha: s, tree: { sha: body?.tree } }, 201);
		}
		if (method === "POST" && path === "/pulls") {
			pulls.add(String(body?.head));
			return json({ number: 7, html_url: "https://github.com/acme/site/pull/7" }, 201);
		}
		if (method === "GET" && path.startsWith("/pulls?")) {
			const head = (url.searchParams.get("head") ?? "").replace(/^acme:/, "");
			return json(
				pulls.has(head) ? [{ number: 7, html_url: "https://github.com/acme/site/pull/7" }] : [],
			);
		}
		if (method === "GET" && path.startsWith("/git/trees/main")) {
			return json({
				tree: [
					{ path: "src", type: "tree" },
					{ path: "src/components/Footer.astro", type: "blob", size: 40 },
					{ path: "src/styles/site.css", type: "blob", size: 900 },
				],
			});
		}
		if (method === "GET" && path === "/contents/src/components/Footer.astro?ref=main") {
			return json({
				type: "file",
				sha: "f".repeat(40),
				size: 18,
				encoding: "base64",
				content: btoa("<footer></footer>\n"),
			});
		}
		return json({ message: "Not Found" }, 404);
	};
	return { refs, calls, fetch: fetch as unknown as typeof globalThis.fetch };
};

const user: User = {
	id: "u1",
	email: "admin@example.com",
	name: "Site Admin",
	avatarUrl: null,
	role: 50,
	emailVerified: true,
	disabled: false,
	data: null,
	createdAt: new Date(0),
	updatedAt: new Date(0),
};

const context = (
	github: GitHubPort | undefined,
	permissions: readonly Permission[] = ["plugins:manage"],
): ToolContext => ({
	user,
	content: {} as ContentPort,
	...(github ? { github } : {}),
	can: (p) => permissions.includes(p),
	adminBase: "/_emdash/admin",
});

const run = async (tools: ToolSet, name: string, input: unknown): Promise<unknown> => {
	const execute = tools[name]?.execute;
	if (!execute) throw new Error(`no tool ${name}`);
	return await execute(input as never, { toolCallId: "call-1", messages: [], context: {} });
};

const rejection = async (promise: Promise<unknown>): Promise<PortError> => {
	try {
		await promise;
	} catch (error) {
		if (isPortError(error)) return error;
		throw error;
	}
	throw new Error("expected a rejection");
};

const PROPOSAL = {
	title: "Use a grid footer",
	body: "Lays the footer out as a grid.",
	files: [
		{ path: "src/components/Footer.astro", content: '<footer class="grid"></footer>\n' },
		{ path: "src/styles/footer.css", content: "footer.grid { display: grid; }\n" },
	],
};

describe("githubTools", () => {
	test("offers list, read and propose with a repo and plugins:manage", () => {
		const repo = fakeRepo();
		const tools = githubTools(
			context(createGitHubPort({ owner: "acme", name: "site", token: "t", fetch: repo.fetch })),
		);
		expect(Object.keys(tools).toSorted()).toEqual([...GITHUB_TOOL_NAMES].toSorted());
	});

	test("offers nothing without a repo", () => {
		expect(githubTools(context(undefined))).toEqual({});
	});

	test("offers nothing to a user without plugins:manage", () => {
		const repo = fakeRepo();
		const port = createGitHubPort({ owner: "acme", name: "site", token: "t", fetch: repo.fetch });
		expect(githubTools(context(port, ["content:edit_any" as Permission]))).toEqual({});
	});

	test("proposeCodeChange opens a pull request and leaves the default branch alone", async () => {
		const repo = fakeRepo();
		const tools = githubTools(
			context(createGitHubPort({ owner: "acme", name: "site", token: "t", fetch: repo.fetch })),
		);
		const result = (await run(tools, "proposeCodeChange", PROPOSAL)) as {
			pullRequest: { number: number; url: string };
			branch: string;
			base: string;
			files: string[];
		};

		expect(result.pullRequest).toEqual({ number: 7, url: "https://github.com/acme/site/pull/7" });
		expect(result.base).toBe("main");
		expect(result.branch).toMatch(/^assistant\/use-a-grid-footer-[0-9a-f]{7}$/);
		expect(result.files).toEqual(PROPOSAL.files.map((f) => f.path));

		expect(repo.refs.get("main")).toBe(MAIN_HEAD);
		expect(repo.refs.get(result.branch)).not.toBe(MAIN_HEAD);
		const writes = repo.calls.filter((c) => c.method !== "GET");
		expect(writes.some((c) => c.path.includes("heads/main"))).toBe(false);
		expect(writes.map((c) => `${c.method} ${c.path}`)).toEqual([
			"POST /git/refs",
			"POST /git/blobs",
			"POST /git/blobs",
			"POST /git/trees",
			"POST /git/commits",
			`PATCH /git/refs/heads/${result.branch}`,
			"POST /pulls",
		]);
		expect(writes[0]?.body).toEqual({ ref: `refs/heads/${result.branch}`, sha: MAIN_HEAD });
		expect(writes[3]?.body?.base_tree).toBe(MAIN_TREE);
		const pr = writes[6]?.body;
		expect(pr?.head).toBe(result.branch);
		expect(pr?.base).toBe("main");
		expect(pr?.title).toBe(PROPOSAL.title);
		expect(String(pr?.body)).toContain("`src/styles/footer.css`");
		expect(String(pr?.body)).not.toContain(user.email);
	});

	test("uses the configured base branch", async () => {
		const calls: { branch: string; fromRef: string }[] = [];
		const port: GitHubPort = {
			repo: "acme/site",
			defaultBranch: async () => "main",
			readFile: async () => ({ content: "", sha: "s" }),
			listTree: async () => [],
			createBranch: async (branch, fromRef) => {
				calls.push({ branch, fromRef });
				return "s";
			},
			commitFiles: async () => "c",
			findPullRequest: async () => null,
			commitsAhead: async () => 0,
			openPullRequest: async ({ branch, base }) => ({
				number: 1,
				url: `https://x/${base}`,
				branch,
			}),
		};
		const tools = githubTools(context(port), { baseBranch: "develop" });
		const result = (await run(tools, "proposeCodeChange", PROPOSAL)) as { base: string };
		expect(result.base).toBe("develop");
		expect(calls[0]?.fromRef).toBe("develop");
	});

	test("the same proposal twice is a conflict naming the branch", async () => {
		const repo = fakeRepo();
		const tools = githubTools(
			context(createGitHubPort({ owner: "acme", name: "site", token: "t", fetch: repo.fetch })),
		);
		const first = (await run(tools, "proposeCodeChange", PROPOSAL)) as { branch: string };
		const e = await rejection(run(tools, "proposeCodeChange", PROPOSAL));
		expect(e.code).toBe("conflict");
		expect(e.message).toContain(first.branch);
		expect(e.message).toContain("https://github.com/acme/site/pull/7");
	});

	test("files outside the writable paths are refused before touching GitHub", async () => {
		const repo = fakeRepo();
		const port = createGitHubPort({ owner: "acme", name: "site", token: "t", fetch: repo.fetch });
		for (const path of ["README.md", "package.json", "scripts/deploy.sh", ".env"]) {
			const e = await rejection(
				run(githubTools(context(port)), "proposeCodeChange", {
					...PROPOSAL,
					files: [{ path, content: "x" }],
				}),
			);
			expect(e.code).toBe("forbidden");
		}
		expect(repo.calls).toHaveLength(0);
	});

	test("the settings' writable paths replace the defaults; the denylist still wins", async () => {
		const repo = fakeRepo();
		const port = createGitHubPort({ owner: "acme", name: "site", token: "t", fetch: repo.fetch });
		const tools = githubTools({ ...context(port), codePaths: ["docs/**", "**/package.json"] });
		const denied = await rejection(
			run(tools, "proposeCodeChange", {
				...PROPOSAL,
				files: [{ path: "docs/package.json", content: "{}" }],
			}),
		);
		expect(denied.code).toBe("forbidden");
		expect((await rejection(run(tools, "proposeCodeChange", PROPOSAL))).code).toBe("forbidden");
		const ok = (await run(tools, "proposeCodeChange", {
			...PROPOSAL,
			files: [{ path: "docs/guide.md", content: "# Guide\n" }],
		})) as { branch: string };
		expect(ok.branch.startsWith("assistant/")).toBe(true);
	});

	test("refuses workflow files before touching GitHub", async () => {
		const repo = fakeRepo();
		const tools = githubTools(
			context(createGitHubPort({ owner: "acme", name: "site", token: "t", fetch: repo.fetch })),
		);
		const e = await rejection(
			run(tools, "proposeCodeChange", {
				...PROPOSAL,
				files: [{ path: ".github/workflows/x.yml", content: "on: push" }],
			}),
		);
		expect(e.code).toBe("forbidden");
		expect(repo.calls).toHaveLength(0);
	});

	test("listSiteFiles and readSiteFile read the base branch", async () => {
		const repo = fakeRepo();
		const tools = githubTools(
			context(createGitHubPort({ owner: "acme", name: "site", token: "t", fetch: repo.fetch })),
		);
		expect(await run(tools, "listSiteFiles", { path: "src/components", limit: 10 })).toEqual({
			branch: "main",
			entries: [{ path: "src/components/Footer.astro", type: "file", size: 40 }],
			truncated: false,
		});
		const listed = (await run(tools, "listSiteFiles", { limit: 1 })) as {
			truncated: boolean;
			entries: unknown[];
		};
		expect(listed.entries).toHaveLength(1);
		expect(listed.truncated).toBe(true);
		expect(await run(tools, "readSiteFile", { path: "/src/components/Footer.astro" })).toEqual({
			path: "src/components/Footer.astro",
			branch: "main",
			content: "<footer></footer>\n",
		});
	});

	test("unexpected errors become a generic message", async () => {
		const port: GitHubPort = {
			repo: "acme/site",
			defaultBranch: async () => {
				throw new Error("internal detail with secret");
			},
			readFile: async () => {
				throw portError("not-found", "Couldn't read x: not found on GitHub.");
			},
			listTree: async () => [],
			createBranch: async () => "s",
			commitFiles: async () => "c",
			findPullRequest: async () => null,
			commitsAhead: async () => 0,
			openPullRequest: async () => ({ number: 1, url: "https://x", branch: "b" }),
		};
		const tools = githubTools(context(port));
		const e = await rejection(run(tools, "listSiteFiles", {}));
		expect(e.message).toBe("The GitHub request failed.");
		const tools2 = githubTools(context(port), { baseBranch: "main" });
		expect((await rejection(run(tools2, "readSiteFile", { path: "x" }))).code).toBe("not-found");
	});
});

const proposalCode = (files: { path: string; content: string }[]) => {
	try {
		checkProposal(files);
		return "ok";
	} catch (error) {
		return isPortError(error) ? error.code : "other";
	}
};

describe("checkProposal", () => {
	test("normalizes paths", () => {
		expect(checkProposal([{ path: "./src/b.ts", content: "x" }])).toEqual([
			{ path: "src/b.ts", content: "x" },
		]);
	});

	test("rejects duplicates, bad paths and oversize changes", () => {
		expect(proposalCode([])).toBe("invalid");
		expect(
			proposalCode([
				{ path: "src/a", content: "1" },
				{ path: "/src/a", content: "2" },
			]),
		).toBe("invalid");
		expect(proposalCode([{ path: "../a", content: "1" }])).toBe("invalid");
		expect(proposalCode([{ path: "src/a", content: "x".repeat(600 * 1024) }])).toBe("invalid");
		expect(
			proposalCode(
				Array.from({ length: 3 }, (_, i) => ({
					path: `src/f${i}`,
					content: "x".repeat(400 * 1024),
				})),
			),
		).toBe("invalid");
		expect(
			proposalCode(Array.from({ length: 21 }, (_, i) => ({ path: `src/f${i}`, content: "x" }))),
		).toBe("invalid");
	});
});

describe("pullRequestBody", () => {
	test("adds the file list and requester name", () => {
		const body = pullRequestBody("Why.", ["a.css"], "Site Admin");
		expect(body).toBe(
			"Why.\n\n---\nProposed in the EmDash admin assistant for Site Admin.\n\nFiles:\n- `a.css`",
		);
	});

	test("works without a name or body", () => {
		expect(pullRequestBody("", ["a"], null)).toBe(
			"---\nProposed in the EmDash admin assistant.\n\nFiles:\n- `a`",
		);
	});
});

/** A port whose branch already exists, with the given state on it. */
const leftoverBranch = (state: {
	pull?: boolean;
	ahead: number;
	files?: Record<string, string>;
}): { port: GitHubPort; commits: number; opened: number } => {
	const counts = { commits: 0, opened: 0 };
	const port: GitHubPort = {
		repo: "acme/site",
		defaultBranch: async () => "main",
		readFile: async (path) => {
			const content = state.files?.[path];
			if (content === undefined) throw portError("not-found", "missing");
			return { content, sha: "s" };
		},
		listTree: async () => [],
		createBranch: async () => {
			throw portError("conflict", "Reference already exists");
		},
		commitFiles: async () => {
			counts.commits += 1;
			return "c";
		},
		findPullRequest: async (branch) =>
			state.pull ? { number: 3, url: "https://github.com/acme/site/pull/3", branch } : null,
		commitsAhead: async () => state.ahead,
		openPullRequest: async ({ branch }) => {
			counts.opened += 1;
			return { number: 4, url: "https://github.com/acme/site/pull/4", branch };
		},
	};
	return Object.assign(counts, { port });
};

describe("a branch left by an earlier attempt", () => {
	const files = PROPOSAL.files;
	const held = Object.fromEntries(files.map((f) => [f.path, f.content]));

	test("with no commits, the commit is made again and the pull request opened", async () => {
		const left = leftoverBranch({ ahead: 0 });
		const result = (await run(githubTools(context(left.port)), "proposeCodeChange", PROPOSAL)) as {
			pullRequest: { number: number };
		};
		expect(result.pullRequest.number).toBe(4);
		expect(left.commits).toBe(1);
		expect(left.opened).toBe(1);
	});

	test("with exactly these files committed, only the pull request is opened", async () => {
		const left = leftoverBranch({ ahead: 1, files: held });
		await run(githubTools(context(left.port)), "proposeCodeChange", PROPOSAL);
		expect(left.commits).toBe(0);
		expect(left.opened).toBe(1);
	});

	test("with other changes on it, nothing is written", async () => {
		const left = leftoverBranch({
			ahead: 2,
			files: { ...held, [files[0]?.path ?? ""]: "someone else's edit" },
		});
		const e = await rejection(run(githubTools(context(left.port)), "proposeCodeChange", PROPOSAL));
		expect(e.code).toBe("conflict");
		expect(left.commits).toBe(0);
		expect(left.opened).toBe(0);
	});

	test("with an open pull request, it's a conflict that links it", async () => {
		const left = leftoverBranch({ pull: true, ahead: 1, files: held });
		const e = await rejection(run(githubTools(context(left.port)), "proposeCodeChange", PROPOSAL));
		expect(e.code).toBe("conflict");
		expect(e.message).toContain("https://github.com/acme/site/pull/3");
		expect(left.opened).toBe(0);
	});
});
