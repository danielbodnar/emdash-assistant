/**
 * GitHubPort over the GitHub REST API: repository metadata, contents,
 * Git Data (refs, blobs, trees, commits) and pulls.
 *
 * Commits go through the Git Data API so several files land in one commit:
 * read the branch head, create blobs, create a tree on the head's tree,
 * create a commit, then move the branch ref. The default branch's ref is
 * never moved. Errors are PortErrors with short messages; the token, URLs
 * and response bodies never appear in them.
 */
import { z } from "zod";
import { type FileChange, type GitHubPort, type TreeEntry, portError } from "../types.ts";
import { type GitHubFailure, githubError, isRateLimited } from "./errors.ts";
import { decodeBase64Utf8, encodePath, isValidBranchName, normalizeRepoPath } from "./paths.ts";

export interface GitHubClientDeps {
	owner: string;
	name: string;
	token: string;
	fetch?: typeof fetch;
	/** Defaults to https://api.github.com. */
	apiBase?: string;
	/** Largest file readFile returns, in bytes. */
	maxReadBytes?: number;
	/** Most entries listTree returns. */
	maxTreeEntries?: number;
}

export const GITHUB_DEFAULTS = {
	apiBase: "https://api.github.com",
	maxReadBytes: 256 * 1024,
	maxTreeEntries: 2000,
} as const;

const repoSchema = z.object({ default_branch: z.string().min(1) });
const refSchema = z.object({ object: z.object({ sha: z.string().min(1) }) });
const shaSchema = z.object({ sha: z.string().min(1) });
const refUpdateSchema = z.object({ ref: z.string() });
const commitSchema = z.object({ sha: z.string().min(1), tree: shaSchema });
const contentSchema = z.object({
	type: z.string(),
	sha: z.string().min(1),
	size: z.number(),
	encoding: z.string().optional(),
	content: z.string().optional(),
});
const treeSchema = z.object({
	truncated: z.boolean().optional(),
	tree: z.array(z.object({ path: z.string(), type: z.string(), size: z.number().optional() })),
});
const pullSchema = z.object({ number: z.number(), html_url: z.url() });

interface RequestSpec<T> {
	method: "GET" | "POST" | "PATCH";
	path: string;
	action: string;
	schema: z.ZodType<T>;
	body?: unknown;
	unprocessable?: GitHubFailure["unprocessable"];
}

interface TreeItem {
	path: string;
	mode: "100644";
	type: "blob";
	sha: string | null;
}

const requirePath = (path: string): string => {
	const normalized = normalizeRepoPath(path);
	if (normalized === null) {
		throw portError("invalid", `"${path.slice(0, 80)}" isn't a valid file path.`);
	}
	return normalized;
};

const requireBranch = (name: string): string => {
	if (!isValidBranchName(name)) throw portError("invalid", "That isn't a valid branch name.");
	return name;
};

export const createGitHubPort = (deps: GitHubClientDeps): GitHubPort => {
	const doFetch = deps.fetch ?? fetch;
	const apiBase = (deps.apiBase ?? GITHUB_DEFAULTS.apiBase).replace(/\/+$/, "");
	const maxReadBytes = deps.maxReadBytes ?? GITHUB_DEFAULTS.maxReadBytes;
	const maxTreeEntries = deps.maxTreeEntries ?? GITHUB_DEFAULTS.maxTreeEntries;
	const repoUrl = `${apiBase}/repos/${encodeURIComponent(deps.owner)}/${encodeURIComponent(deps.name)}`;

	const request = async <T>(spec: RequestSpec<T>): Promise<T> => {
		const hasBody = spec.body !== undefined;
		const init: RequestInit = {
			method: spec.method,
			headers: {
				Accept: "application/vnd.github+json",
				Authorization: `Bearer ${deps.token}`,
				"User-Agent": "emdash-assistant",
				"X-GitHub-Api-Version": "2022-11-28",
				...(hasBody ? { "Content-Type": "application/json" } : {}),
			},
			...(hasBody ? { body: JSON.stringify(spec.body) } : {}),
		};
		let response: Response;
		try {
			response = await doFetch(`${repoUrl}${spec.path}`, init);
		} catch {
			throw portError("unavailable", "Couldn't reach GitHub.");
		}
		if (!response.ok) {
			throw githubError({
				status: response.status,
				action: spec.action,
				rateLimited: isRateLimited(response.status, response.headers),
				...(spec.unprocessable ? { unprocessable: spec.unprocessable } : {}),
			});
		}
		const json: unknown = await response.json().catch(() => undefined);
		const parsed = spec.schema.safeParse(json);
		if (!parsed.success) {
			throw portError(
				"unavailable",
				`Unexpected answer from GitHub when trying to ${spec.action}.`,
			);
		}
		return parsed.data;
	};

	let defaultBranchMemo: Promise<string> | null = null;
	const defaultBranch = (): Promise<string> => {
		defaultBranchMemo ??= request({
			method: "GET",
			path: "",
			action: "read the repository",
			schema: repoSchema,
		}).then(
			(r) => r.default_branch,
			(error: unknown) => {
				defaultBranchMemo = null;
				throw error;
			},
		);
		return defaultBranchMemo;
	};

	const branchHead = async (branch: string): Promise<string> => {
		const ref = await request({
			method: "GET",
			path: `/git/ref/heads/${encodePath(requireBranch(branch))}`,
			action: `find branch ${branch}`,
			schema: refSchema,
		});
		return ref.object.sha;
	};

	const readFile: GitHubPort["readFile"] = async (path, ref) => {
		const file = requirePath(path);
		const query = ref === undefined ? "" : `?ref=${encodeURIComponent(ref)}`;
		const body = await request({
			method: "GET",
			path: `/contents/${encodePath(file)}${query}`,
			action: `read ${file}`,
			schema: z.union([contentSchema, z.array(z.unknown())]),
		});
		if (Array.isArray(body) || body.type !== "file") {
			throw portError("invalid", `${file} is a directory, not a file.`);
		}
		if (body.size > maxReadBytes || body.encoding !== "base64" || body.content === undefined) {
			throw portError("invalid", `${file} is too large to read (limit ${maxReadBytes} bytes).`);
		}
		const content = decodeBase64Utf8(body.content);
		if (content === null) throw portError("invalid", `${file} is a binary file.`);
		return { content, sha: body.sha };
	};

	const listTree: GitHubPort["listTree"] = async (path, ref) => {
		const trimmed = path?.trim() ?? "";
		const prefix = trimmed === "" || trimmed === "/" || trimmed === "." ? "" : requirePath(trimmed);
		const treeRef = ref ?? (await defaultBranch());
		const body = await request({
			method: "GET",
			path: `/git/trees/${encodeURIComponent(treeRef)}?recursive=1`,
			action: "list files",
			schema: treeSchema,
		});
		const under = (p: string): boolean => prefix === "" || p.startsWith(`${prefix}/`);
		return body.tree
			.filter((e) => (e.type === "blob" || e.type === "tree") && under(e.path))
			.slice(0, maxTreeEntries)
			.map((e): TreeEntry => ({
				path: e.path,
				type: e.type === "blob" ? "file" : "dir",
				size: e.type === "blob" ? (e.size ?? null) : null,
			}));
	};

	const createBranch: GitHubPort["createBranch"] = async (name, fromRef) => {
		const branch = requireBranch(name);
		const sha = await branchHead(fromRef);
		await request({
			method: "POST",
			path: "/git/refs",
			action: `create branch ${branch}`,
			schema: refUpdateSchema,
			body: { ref: `refs/heads/${branch}`, sha },
			unprocessable: { code: "conflict", message: `Branch ${branch} already exists.` },
		});
		return sha;
	};

	const uploadBlob = async (file: FileChange): Promise<TreeItem> => {
		if (file.content === null) return { path: file.path, mode: "100644", type: "blob", sha: null };
		const blob = await request({
			method: "POST",
			path: "/git/blobs",
			action: `upload ${file.path}`,
			schema: shaSchema,
			body: { content: file.content, encoding: "utf-8" },
		});
		return { path: file.path, mode: "100644", type: "blob", sha: blob.sha };
	};

	const commitFiles: GitHubPort["commitFiles"] = async (branchName, message, changes) => {
		const branch = requireBranch(branchName);
		if (branch === (await defaultBranch())) {
			throw portError("forbidden", "Won't commit to the default branch. Use a new branch.");
		}
		if (changes.length === 0) throw portError("invalid", "A commit needs at least one file.");
		const files = changes.map((c): FileChange => ({
			path: requirePath(c.path),
			content: c.content,
		}));
		if (new Set(files.map((f) => f.path)).size !== files.length) {
			throw portError("invalid", "Each file may appear only once in a commit.");
		}

		const head = await branchHead(branch);
		const parent = await request({
			method: "GET",
			path: `/git/commits/${encodeURIComponent(head)}`,
			action: `read the head of ${branch}`,
			schema: commitSchema,
		});
		// Sequential, so the request order is predictable and GitHub isn't burst.
		const items: TreeItem[] = [];
		for (const file of files) items.push(await uploadBlob(file));

		const tree = await request({
			method: "POST",
			path: "/git/trees",
			action: "build the commit tree",
			schema: shaSchema,
			body: { base_tree: parent.tree.sha, tree: items },
		});
		const commit = await request({
			method: "POST",
			path: "/git/commits",
			action: "create the commit",
			schema: shaSchema,
			body: { message, tree: tree.sha, parents: [head] },
		});
		await request({
			method: "PATCH",
			path: `/git/refs/heads/${encodePath(branch)}`,
			action: `update branch ${branch}`,
			schema: refUpdateSchema,
			body: { sha: commit.sha, force: false },
			unprocessable: {
				code: "conflict",
				message: `Branch ${branch} moved while committing. Try again.`,
			},
		});
		return commit.sha;
	};

	const openPullRequest: GitHubPort["openPullRequest"] = async ({ branch, base, title, body }) => {
		const pull = await request({
			method: "POST",
			path: "/pulls",
			action: "open the pull request",
			schema: pullSchema,
			body: { title, head: requireBranch(branch), base: requireBranch(base), body },
			unprocessable: {
				code: "conflict",
				message: "GitHub refused the pull request. One may already exist for this branch.",
			},
		});
		return { number: pull.number, url: pull.html_url, branch };
	};

	const findPullRequest: GitHubPort["findPullRequest"] = async (branchName) => {
		const branch = requireBranch(branchName);
		const head = encodeURIComponent(`${deps.owner}:${branch}`);
		const pulls = await request({
			method: "GET",
			path: `/pulls?state=open&head=${head}&per_page=1`,
			action: `look up the pull request for ${branch}`,
			schema: z.array(pullSchema),
		});
		const pull = pulls[0];
		return pull ? { number: pull.number, url: pull.html_url, branch } : null;
	};

	const commitsAhead: GitHubPort["commitsAhead"] = async (branchName, baseName) => {
		const branch = requireBranch(branchName);
		const base = requireBranch(baseName);
		const compare = await request({
			method: "GET",
			path: `/compare/${encodePath(base)}...${encodePath(branch)}`,
			action: `compare ${branch} with ${base}`,
			schema: z.object({ ahead_by: z.number().int().min(0) }),
		});
		return compare.ahead_by;
	};

	return {
		repo: `${deps.owner}/${deps.name}`,
		defaultBranch,
		readFile,
		listTree,
		createBranch,
		commitFiles,
		findPullRequest,
		commitsAhead,
		openPullRequest,
	};
};
