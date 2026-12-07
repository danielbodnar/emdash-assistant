/**
 * Pure checks for repository paths, branch names and file contents.
 */

const MAX_PATH_LENGTH = 400;

/**
 * Normalizes a repository-relative path: strips leading "./" and "/".
 * Returns null for empty paths, "." or ".." segments, ".git" segments,
 * backslashes and control characters.
 */
export const normalizeRepoPath = (input: string): string | null => {
	const trimmed = input.trim().replace(/^(\.\/|\/)+/, "");
	if (trimmed === "" || trimmed.length > MAX_PATH_LENGTH) return null;
	// oxlint-disable-next-line no-control-regex
	if (/[\\\u0000-\u001f\u007f]/.test(trimmed)) return null;
	const segments = trimmed.replace(/\/+$/, "").split("/");
	const bad = segments.some((s) => s === "" || s === "." || s === ".." || s === ".git");
	return bad ? null : segments.join("/");
};

/** Paths a proposal may not write. Workflows run with repository secrets. */
const PROTECTED_PREFIXES = [".github/workflows/", ".github/actions/"] as const;

export const isProtectedPath = (path: string): boolean => {
	const lower = path.toLowerCase();
	return PROTECTED_PREFIXES.some((p) => lower.startsWith(p));
};

/** A subset of `git check-ref-format` rules, enough to reject anything odd. */
export const isValidBranchName = (name: string): boolean =>
	name.length > 0 &&
	name.length <= 200 &&
	// oxlint-disable-next-line no-control-regex
	!/[\u0000- \u007f~^:?*[\\]/.test(name) &&
	!name.includes("..") &&
	!name.includes("@{") &&
	!name.includes("//") &&
	!name.startsWith("/") &&
	!name.startsWith("-") &&
	!name.endsWith("/") &&
	!name.endsWith(".") &&
	!name.endsWith(".lock") &&
	name.split("/").every((s) => !s.startsWith("."));

/**
 * Decodes GitHub's base64 file content (wrapped at 60 columns) as UTF-8.
 * Returns null when the bytes aren't valid UTF-8, i.e. a binary file.
 */
export const decodeBase64Utf8 = (encoded: string): string | null => {
	const binary = atob(encoded.replace(/\s+/g, ""));
	const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return null;
	}
};

/** Encodes each path segment for use in a URL path. */
export const encodePath = (path: string): string =>
	path.split("/").map(encodeURIComponent).join("/");

export const byteLength = (text: string): number => new TextEncoder().encode(text).byteLength;
