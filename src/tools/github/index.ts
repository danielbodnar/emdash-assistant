/**
 * Code tools over the site's repository: listSiteFiles, readSiteFile and
 * proposeCodeChange.
 *
 * proposeCodeChange creates a branch under "assistant/", commits every file in
 * one commit and opens a pull request against the base branch. It needs
 * approval in the chat (APPROVAL_REQUIRED; the endpoint applies it). The tools
 * exist only when ctx.github is set and the user has plugins:manage.
 */
import { type ToolSet, tool } from "ai";
import { z } from "zod";
import { DEFAULT_CODE_PATHS, writablePath } from "../../github/path-policy.ts";
import { byteLength, isProtectedPath, normalizeRepoPath } from "../../github/paths.ts";
import {
	type GitHubPort,
	type ToolContext,
	type ToolName,
	isPortError,
	portError,
} from "../../types.ts";
import { BRANCH_PREFIX, type ProposedFile, proposalBranchName } from "./branch.ts";

export { codeProposalsEnabled } from "./available.ts";
export { proposalBranchName } from "./branch.ts";

export const GITHUB_TOOL_NAMES = [
	"listSiteFiles",
	"readSiteFile",
	"proposeCodeChange",
] as const satisfies readonly ToolName[];

export interface GitHubToolOptions {
	/** Branch to read from and open pull requests against. Defaults to the repo's default branch. */
	baseBranch?: string | null;
}

export const PROPOSAL_LIMITS = {
	maxFiles: 20,
	maxFileBytes: 512 * 1024,
	maxTotalBytes: 1024 * 1024,
} as const;

/** Keeps PortError messages; replaces anything else with a generic one. */
const safely = async <T>(run: () => Promise<T>): Promise<T> => {
	try {
		return await run();
	} catch (error) {
		if (isPortError(error)) throw error;
		throw portError("unavailable", "The GitHub request failed.");
	}
};

const requirePath = (path: string): string => {
	const normalized = normalizeRepoPath(path);
	if (normalized === null)
		throw portError("invalid", `"${path.slice(0, 80)}" isn't a valid file path.`);
	return normalized;
};

/**
 * Validates and normalizes proposed files against the writable paths. The
 * denylist in path-policy.ts always wins. Pure; throws PortErrors.
 */
export const checkProposal = (
	files: readonly ProposedFile[],
	allowed: readonly string[] = DEFAULT_CODE_PATHS,
): ProposedFile[] => {
	if (files.length === 0) throw portError("invalid", "A proposal needs at least one file.");
	if (files.length > PROPOSAL_LIMITS.maxFiles) {
		throw portError("invalid", `A proposal may change at most ${PROPOSAL_LIMITS.maxFiles} files.`);
	}
	const checked = files.map((f) => ({ path: requirePath(f.path), content: f.content }));
	const paths = new Set<string>();
	let total = 0;
	for (const file of checked) {
		if (paths.has(file.path)) throw portError("invalid", `${file.path} appears twice.`);
		paths.add(file.path);
		if (isProtectedPath(file.path)) {
			throw portError(
				"forbidden",
				`${file.path} is a CI workflow file. Proposals can't change those.`,
			);
		}
		const verdict = writablePath(file.path, allowed);
		if (!verdict.ok) throw portError("forbidden", verdict.reason);
		const bytes = byteLength(file.content);
		if (bytes > PROPOSAL_LIMITS.maxFileBytes)
			throw portError("invalid", `${file.path} is too large.`);
		total += bytes;
	}
	if (total > PROPOSAL_LIMITS.maxTotalBytes)
		throw portError("invalid", "The proposal is too large.");
	return checked;
};

export const pullRequestBody = (
	body: string,
	files: readonly string[],
	requester: string | null,
): string =>
	[
		body.trim(),
		"",
		"---",
		`Proposed in the EmDash admin assistant${requester ? ` for ${requester}` : ""}.`,
		"",
		"Files:",
		...files.map((f) => `- \`${f}\``),
	]
		.join("\n")
		.trimStart();

const baseOf = async (github: GitHubPort, options: GitHubToolOptions): Promise<string> =>
	options.baseBranch ?? (await github.defaultBranch());

/** Whether the branch's files already hold exactly the proposed contents. */
const branchHolds = async (
	github: GitHubPort,
	branch: string,
	files: readonly ProposedFile[],
): Promise<boolean> => {
	for (const file of files) {
		const found = await github.readFile(file.path, branch).catch(() => null);
		if (found?.content !== file.content) return false;
	}
	return true;
};

/**
 * Creates the proposal branch, or picks up one an earlier attempt left behind.
 * The branch name hashes the files, so an existing branch is this proposal:
 * - with an open pull request, it was proposed already (conflict);
 * - with no commits past the base, the commit failed: commit again;
 * - with commits holding exactly these files, opening the pull request failed: open it;
 * - with anything else on it, it's someone's work: conflict, nothing touched.
 */
export const nextStep = async (
	github: GitHubPort,
	branch: string,
	base: string,
	files: readonly ProposedFile[],
): Promise<"commit" | "open"> => {
	const created = await github.createBranch(branch, base).then(
		() => true,
		(error: unknown) => {
			if (isPortError(error) && error.code === "conflict") return false;
			throw error;
		},
	);
	if (created) return "commit";
	const pull = await github.findPullRequest(branch);
	if (pull !== null) {
		throw portError(
			"conflict",
			`These exact changes were proposed before on ${branch}, in pull request #${pull.number}: ${pull.url}`,
		);
	}
	if ((await github.commitsAhead(branch, base)) === 0) return "commit";
	if (await branchHolds(github, branch, files)) return "open";
	throw portError(
		"conflict",
		`Branch ${branch} already exists with other changes on it. Delete the branch or change the proposal.`,
	);
};

const listInput = z.object({
	path: z
		.string()
		.max(400)
		.optional()
		.describe('Directory to list, e.g. "src/components". Omit for the whole repo.'),
	limit: z
		.number()
		.int()
		.min(1)
		.max(500)
		.optional()
		.describe("Most entries to return. Default 200."),
});

const readInput = z.object({
	path: z
		.string()
		.min(1)
		.max(400)
		.describe('File path from the repository root, e.g. "src/layouts/Base.astro".'),
});

const proposeInput = z.object({
	title: z.string().trim().min(3).max(120).describe("Pull request title, in the imperative."),
	body: z.string().max(20_000).describe("What changes and why, for the reviewer."),
	files: z
		.array(
			z.object({
				path: z.string().min(1).max(400).describe("File path from the repository root."),
				content: z
					.string()
					.max(PROPOSAL_LIMITS.maxFileBytes)
					.describe("The file's full new contents."),
			}),
		)
		.min(1)
		.max(PROPOSAL_LIMITS.maxFiles),
});

const DEFAULT_LIST_LIMIT = 200;

export const githubTools = (ctx: ToolContext, options: GitHubToolOptions = {}): ToolSet => {
	const github = ctx.github;
	if (github === undefined || !ctx.can("plugins:manage")) return {};

	return {
		listSiteFiles: tool({
			description: `List files in the site's repository (${github.repo}) on its base branch.`,
			inputSchema: listInput,
			execute: ({ path, limit = DEFAULT_LIST_LIMIT }) =>
				safely(async () => {
					const branch = await baseOf(github, options);
					const entries = await github.listTree(path, branch);
					return {
						branch,
						entries: entries.slice(0, limit),
						truncated: entries.length > limit,
					};
				}),
		}),

		readSiteFile: tool({
			description: `Read one text file from the site's repository (${github.repo}) on its base branch.`,
			inputSchema: readInput,
			execute: ({ path }) =>
				safely(async () => {
					const branch = await baseOf(github, options);
					const file = await github.readFile(requirePath(path), branch);
					return { path: requirePath(path), branch, content: file.content };
				}),
		}),

		proposeCodeChange: tool({
			description:
				"Propose a change to the site's code as a pull request. Creates a branch, commits the files " +
				"with their full new contents, and opens a pull request for review. Nothing changes on the " +
				"live site until someone merges it. Read each file first and send complete contents.",
			inputSchema: proposeInput,
			execute: ({ title, body, files }) =>
				safely(async () => {
					const checked = checkProposal(files, ctx.codePaths ?? DEFAULT_CODE_PATHS);
					const base = await baseOf(github, options);
					const branch = proposalBranchName(title, checked);
					if (branch === base || !branch.startsWith(BRANCH_PREFIX))
						throw portError("forbidden", "Won't propose changes on the base branch.");
					const next = await nextStep(github, branch, base, checked);
					if (next === "commit") await github.commitFiles(branch, title, checked);
					const paths = checked.map((f) => f.path);
					const pull = await github.openPullRequest({
						branch,
						base,
						title,
						body: pullRequestBody(body, paths, ctx.user.name),
					});
					return {
						pullRequest: { number: pull.number, url: pull.url },
						branch,
						base,
						files: paths,
					};
				}),
		}),
	};
};
