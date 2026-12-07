/**
 * Branch names for code proposals: "assistant/<slug>-<hash>".
 *
 * The hash covers the files' paths and contents, so the same proposal maps to
 * the same branch and a repeat is caught as "branch already exists".
 */

export const BRANCH_PREFIX = "assistant/";
const MAX_SLUG = 40;

export const slugify = (title: string): string => {
	const slug = title
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, MAX_SLUG)
		.replace(/-+$/, "");
	return slug === "" ? "change" : slug;
};

/** FNV-1a, 32 bits, over UTF-8 bytes. Not cryptographic; it names branches. */
export const fnv1a32 = (text: string): string => {
	let hash = 0x811c9dc5;
	for (const byte of new TextEncoder().encode(text)) {
		hash ^= byte;
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16).padStart(8, "0");
};

export interface ProposedFile {
	path: string;
	content: string;
}

/** Order-independent hash of the files. */
export const contentHash = (files: readonly ProposedFile[]): string =>
	fnv1a32(
		files
			.toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
			.map((f) => `${f.path}\u0000${f.content}`)
			.join("\u0000\u0000"),
	);

export const proposalBranchName = (title: string, files: readonly ProposedFile[]): string =>
	`${BRANCH_PREFIX}${slugify(title)}-${contentHash(files).slice(0, 7)}`;
