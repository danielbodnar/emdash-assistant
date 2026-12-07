/**
 * Which repository paths a code proposal may write. Pure.
 *
 * Pushing a branch can start CI and preview builds before anyone merges, so a
 * proposal may only touch content and component paths. Two lists decide:
 *
 * - The writable list (site settings, default DEFAULT_CODE_PATHS): glob
 *   patterns a path must match. `*` matches within one path segment, `**`
 *   matches any number of segments.
 * - The denylist below, which always wins: build and dependency config, agent
 *   and editor config, CI, scripts, and every dotfile or dot-directory at the
 *   repository root (`.husky/`, `.devcontainer/` and the like run code too).
 *   Matching ignores case, since some checkouts are case-insensitive.
 */

/** Paths a proposal may write unless the settings say otherwise. */
export { DEFAULT_CODE_PATHS } from "../types.ts";

/** File names denied in any directory: they install, build or instruct. */
const DENIED_NAMES: ReadonlySet<string> = new Set([
	"package.json",
	"bun.lock",
	"agents.md",
	"claude.md",
	".mcp.json",
	"bunfig.toml",
	".npmrc",
	".yarnrc",
	".yarnrc.yml",
	"dockerfile",
	"makefile",
	"justfile",
]);

/** File name patterns denied in any directory. */
const DENIED_NAME_PATTERNS: readonly RegExp[] = [
	/\.lock$/,
	/^wrangler\.json/,
	/^wrangler\.toml$/,
	/^astro\.config\./,
	/^vite\.config\./,
	/^vitest\.config\./,
	/^svelte\.config\./,
	/^tsconfig.*\.json$/,
	/^\.env(?:\.|$)/,
];

/** Directories denied at any depth: agent, editor and CI config. */
const DENIED_DIRS: ReadonlySet<string> = new Set([
	".claude",
	".agents",
	".github",
	".cursor",
	".vscode",
]);

/** Top-level directories denied: they hold code that runs outside the site. */
const DENIED_ROOT_DIRS: ReadonlySet<string> = new Set(["scripts"]);

/** Why a path is denied, or null when the denylist allows it. Takes a normalized path. */
export const deniedReason = (path: string): string | null => {
	const segments = path.toLowerCase().split("/");
	const name = segments.at(-1) ?? "";
	const dirs = segments.slice(0, -1);
	if ((segments[0] ?? "").startsWith("."))
		return "a dotfile or dot-directory at the repository root";
	if (DENIED_NAMES.has(name) || DENIED_NAME_PATTERNS.some((p) => p.test(name))) {
		return "build, dependency or agent configuration";
	}
	if (dirs.some((dir) => DENIED_DIRS.has(dir))) return "agent, editor or CI configuration";
	if (dirs.length > 0 && DENIED_ROOT_DIRS.has(dirs[0] ?? "")) return "a script outside the site";
	return null;
};

const escapeRegExp = (text: string): string => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

/** Pure: a glob pattern as an anchored, case-insensitive RegExp. */
export const patternRegExp = (pattern: string): RegExp => {
	const source = pattern
		.split("**")
		.map((part) => part.split("*").map(escapeRegExp).join("[^/]*"))
		.join("\u0000");
	// A leading "**/" may match no directories, so "**/x.ts" matches "x.ts".
	const regex = source.replaceAll("\u0000/", "(?:.*/)?").replaceAll("\u0000", ".*");
	return new RegExp(`^${regex}$`, "i");
};

export const matchesAny = (path: string, patterns: readonly string[]): boolean =>
	patterns.some((pattern) => patternRegExp(pattern).test(path));

export type PathVerdict = { ok: true } | { ok: false; reason: string };

/** Whether a proposal may write `path` (already normalized). The denylist wins. */
export const writablePath = (path: string, allowed: readonly string[]): PathVerdict => {
	const denied = deniedReason(path);
	if (denied !== null)
		return { ok: false, reason: `${path} is ${denied}, which proposals can't change.` };
	if (!matchesAny(path, allowed)) {
		return {
			ok: false,
			reason: `${path} is outside the paths proposals may change (${allowed.join(", ") || "none"}).`,
		};
	}
	return { ok: true };
};
