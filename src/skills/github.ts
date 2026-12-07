/**
 * Import a skill folder from GitHub: SKILL.md plus the text files beside it,
 * within EXTENSION_LIMITS. Only github.com, api.github.com and
 * raw.githubusercontent.com are contacted, through safeFetch.
 *
 * The URL names a folder (`github.com/<o>/<r>/tree/<ref>/<path>`) or its
 * SKILL.md (`.../blob/<ref>/<path>/SKILL.md`, or
 * `raw.githubusercontent.com/<o>/<r>/<ref>/<path>/SKILL.md`). The ref is one
 * path segment: a branch, tag or commit without slashes. The folder is listed
 * with the unauthenticated contents API, with its subfolders one level deep,
 * and files are downloaded from their `download_url`, which must be on
 * raw.githubusercontent.com. Listed sizes are checked against the limits
 * before anything is downloaded, and downloads are capped again as they're
 * read. Reference files that are binary or over the per-file limit, files
 * that aren't UTF-8 text, deeper folders, links and submodules are skipped
 * and reported. Only the text kept counts toward the total.
 */
import { z } from "zod";
import { decodeUtf8, safeFetch } from "../net/safe-fetch.ts";
import { checkPublicUrl } from "../net/url-policy.ts";
import { EXTENSION_LIMITS, portError, skillFileSchema, type SkillFile } from "../types.ts";
import { parseSkillMd, type ParsedSkill } from "./frontmatter.ts";

export interface ImportedSkill extends ParsedSkill {
	files: readonly SkillFile[];
	/** Normalised source URL to store on the record. */
	sourceUrl: string;
	/** Paths skipped: not UTF-8 text, or not a plain file one level deep. */
	skipped: readonly string[];
}

export interface GitHubImportDeps {
	fetch: typeof fetch;
	signal?: AbortSignal;
}

export interface GitHubFolder {
	owner: string;
	repo: string;
	ref: string;
	/** Folder path in the repo, "" for its root. */
	path: string;
}

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const REF = /^[A-Za-z0-9_.-]{1,250}$/;
const SKILL_FILE = "SKILL.md";
const RAW_HOST = "raw.githubusercontent.com";
const HEADERS = { Accept: "application/vnd.github+json", "User-Agent": "emdash-assistant" };
const LISTING_BYTES = 1_048_576;
const DOWNLOAD_BATCH = 6;

const invalid = (message: string) => portError("invalid", message);

const UNSUPPORTED =
	"Use a GitHub URL of a skill folder or its SKILL.md, such as https://github.com/<owner>/<repo>/tree/<branch>/<folder>.";

const segmentOk = (segment: string): boolean =>
	segment !== "" &&
	segment !== "." &&
	segment !== ".." &&
	!segment.includes("/") &&
	!segment.includes("\\");

/** Pure: the folder a GitHub URL names, or null when it isn't a supported skill URL. */
export const parseGitHubSkillUrl = (input: string): GitHubFolder | null => {
	const checked = checkPublicUrl(input);
	if (!checked.ok) return null;
	const { url } = checked;
	let parts: string[];
	try {
		parts = url.pathname
			.split("/")
			.filter((part) => part !== "")
			.map((part) => decodeURIComponent(part));
	} catch {
		return null;
	}
	let owner: string | undefined;
	let repo: string | undefined;
	let ref: string | undefined;
	let rest: string[];
	if (url.hostname === "github.com") {
		const [o, r, kind, f, ...tail] = parts;
		if (kind !== "tree" && kind !== "blob") return null;
		[owner, repo, ref, rest] = [o, r, f, tail];
		if (kind === "blob" && tail.at(-1) !== SKILL_FILE) return null;
	} else if (url.hostname === RAW_HOST) {
		const [o, r, f, ...tail] = parts;
		[owner, repo, ref, rest] = [o, r, f, tail];
		if (tail.at(-1) !== SKILL_FILE) return null;
	} else {
		return null;
	}
	if (owner === undefined || repo === undefined || ref === undefined) return null;
	if (!NAME.test(owner) || !NAME.test(repo) || !REF.test(ref)) return null;
	if (!rest.every(segmentOk)) return null;
	const folder = rest.at(-1) === SKILL_FILE ? rest.slice(0, -1) : rest;
	return { owner, repo, ref, path: folder.join("/") };
};

const encodePath = (path: string): string =>
	path === "" ? "" : `/${path.split("/").map(encodeURIComponent).join("/")}`;

/** Pure: the github.com URL of a folder, stored as the skill's source. */
export const folderUrl = (folder: GitHubFolder): string =>
	`https://github.com/${folder.owner}/${folder.repo}/tree/${encodeURIComponent(folder.ref)}${encodePath(folder.path)}`;

/** Pure: the contents API URL that lists a folder. */
export const contentsUrl = (folder: GitHubFolder): string =>
	`https://api.github.com/repos/${folder.owner}/${folder.repo}/contents${encodePath(folder.path)}?ref=${encodeURIComponent(folder.ref)}`;

const entrySchema = z.object({
	name: z.string(),
	path: z.string(),
	type: z.string(),
	size: z.number().int().nonnegative(),
	download_url: z.string().nullable().optional(),
});
type Entry = z.output<typeof entrySchema>;

export interface Wanted {
	/** Relative to the skill folder. */
	path: string;
	size: number;
	downloadUrl: string;
}

interface Context {
	fetch: typeof fetch;
	signal: AbortSignal;
}

const kib = (bytes: number): string => `${bytes / 1024} KiB`;

const fetchFailure = (status: number | undefined, timedOut: boolean) => {
	if (timedOut) {
		return portError(
			"unavailable",
			`The import took longer than ${EXTENSION_LIMITS.skillImportMs / 1000} seconds.`,
		);
	}
	if (status === 404) return portError("not-found", "GitHub has no public folder at that URL.");
	if (status === 403 || status === 429) {
		return portError("unavailable", "GitHub refused the request. Wait a while and try again.");
	}
	return portError("unavailable", "GitHub couldn't be reached. Try again later.");
};

const listFolder = async (ctx: Context, folder: GitHubFolder): Promise<readonly Entry[]> => {
	const result = await safeFetch(contentsUrl(folder), {
		fetch: ctx.fetch,
		maxBytes: LISTING_BYTES,
		timeoutMs: EXTENSION_LIMITS.skillImportMs,
		signal: ctx.signal,
		headers: HEADERS,
	});
	if (!result.ok) throw fetchFailure(result.status, result.reason === "timeout");
	const text = result.truncated ? null : decodeUtf8(result.bytes);
	let json: unknown = null;
	try {
		json = text === null ? null : JSON.parse(text);
	} catch {
		json = null;
	}
	if (json !== null && !Array.isArray(json)) {
		throw invalid("That URL names a file. Use the skill's folder or its SKILL.md.");
	}
	const entries = z.array(entrySchema).safeParse(json);
	if (!entries.success) throw portError("unavailable", "GitHub sent an answer that can't be read.");
	return entries.data;
};

const relativePath = (base: string, path: string): string =>
	base === "" ? path : path.startsWith(`${base}/`) ? path.slice(base.length + 1) : "";

/** Splits a listing into files to download and paths to skip. */
const classify = (
	base: string,
	entries: readonly Entry[],
): { files: Wanted[]; folders: Entry[]; skipped: string[] } => {
	const files: Wanted[] = [];
	const folders: Entry[] = [];
	const skipped: string[] = [];
	for (const entry of entries) {
		const path = relativePath(base, entry.path);
		if (!skillFileSchema.shape.path.safeParse(path).success) {
			skipped.push(entry.path);
		} else if (entry.type === "dir") {
			folders.push(entry);
		} else if (entry.type === "file" && typeof entry.download_url === "string") {
			files.push({ path, size: entry.size, downloadUrl: entry.download_url });
		} else {
			skipped.push(path);
		}
	}
	return { files, folders, skipped };
};

/** Extensions of files that are never text, skipped without a download. */
const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
	"png",
	"jpg",
	"jpeg",
	"gif",
	"webp",
	"avif",
	"ico",
	"bmp",
	"tif",
	"tiff",
	"pdf",
	"zip",
	"gz",
	"tgz",
	"bz2",
	"xz",
	"7z",
	"rar",
	"tar",
	"woff",
	"woff2",
	"ttf",
	"otf",
	"eot",
	"mp3",
	"mp4",
	"mov",
	"webm",
	"wav",
	"ogg",
	"wasm",
	"exe",
	"dll",
	"so",
	"dylib",
	"bin",
]);

/** Pure: whether a path's extension marks a file that's never text. */
export const isBinaryPath = (path: string): boolean => {
	const name = path.split("/").at(-1) ?? "";
	const dot = name.lastIndexOf(".");
	return dot > 0 && BINARY_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
};

const tooLarge = (path: string): string =>
	`${path} is larger than ${kib(EXTENSION_LIMITS.skillFileBytes)}, the limit for one file.`;

const tooMuch = (bytes: number): string =>
	`The folder holds ${Math.ceil(bytes / 1024)} KiB of text. The limit is ${kib(EXTENSION_LIMITS.skillTotalBytes)} in total.`;

/**
 * Pure: which listed files to download, and which to skip and report: a
 * reference file listed over the per-file limit, or one whose extension marks
 * it as binary. SKILL.md over the limit fails the import. The file count and
 * the listed total of what's left are checked before any download.
 */
export const planDownloads = (
	files: readonly Wanted[],
): { download: Wanted[]; skipped: string[] } => {
	const skillMd = files.find((file) => file.path === SKILL_FILE);
	if (skillMd !== undefined && skillMd.size > EXTENSION_LIMITS.skillFileBytes) {
		throw invalid(tooLarge(SKILL_FILE));
	}
	const skipped: string[] = [];
	const download: Wanted[] = [];
	for (const file of files) {
		const reference = file.path !== SKILL_FILE;
		if (reference && (file.size > EXTENSION_LIMITS.skillFileBytes || isBinaryPath(file.path))) {
			skipped.push(file.path);
		} else {
			download.push(file);
		}
	}
	const references = download.length - (skillMd === undefined ? 0 : 1);
	if (references > EXTENSION_LIMITS.skillFiles) {
		throw invalid(
			`The folder has ${references} files besides SKILL.md. The limit is ${EXTENSION_LIMITS.skillFiles}.`,
		);
	}
	const listed = download.reduce((sum, file) => sum + file.size, 0);
	if (listed > EXTENSION_LIMITS.skillTotalBytes) throw invalid(tooMuch(listed));
	return { download, skipped };
};

type Downloaded = { path: string; content: string | null };

/**
 * Downloads one file. Content is null for a reference file that turns out
 * not to be UTF-8 text, or larger than the per-file limit; the import skips
 * and reports it. SKILL.md over the limit fails the import.
 */
const download = async (ctx: Context, file: Wanted): Promise<Downloaded> => {
	const checked = checkPublicUrl(file.downloadUrl);
	if (!checked.ok || checked.url.hostname !== RAW_HOST) {
		throw portError("unavailable", "GitHub sent a download address that isn't allowed.");
	}
	const result = await safeFetch(checked.url.href, {
		fetch: ctx.fetch,
		maxBytes: EXTENSION_LIMITS.skillFileBytes,
		timeoutMs: EXTENSION_LIMITS.skillImportMs,
		signal: ctx.signal,
		headers: { "User-Agent": HEADERS["User-Agent"] },
		maxRedirects: 0,
	});
	if (!result.ok) throw fetchFailure(result.status, result.reason === "timeout");
	if (result.truncated) {
		if (file.path === SKILL_FILE) throw invalid(tooLarge(SKILL_FILE));
		return { path: file.path, content: null };
	}
	const text = decodeUtf8(result.bytes);
	return { path: file.path, content: text === null || text.includes("\u0000") ? null : text };
};

const downloadAll = async (
	ctx: Context,
	files: readonly Wanted[],
): Promise<readonly Downloaded[]> => {
	const results: Downloaded[] = [];
	for (let start = 0; start < files.length; start += DOWNLOAD_BATCH) {
		const batch = files.slice(start, start + DOWNLOAD_BATCH);
		results.push(...(await Promise.all(batch.map((file) => download(ctx, file)))));
	}
	return results;
};

const textBytes = (text: string): number => new TextEncoder().encode(text).byteLength;

/** Throws PortError with a safe message. */
export const importGitHubSkill = async (
	url: string,
	deps: GitHubImportDeps,
): Promise<ImportedSkill> => {
	const folder = parseGitHubSkillUrl(url);
	if (folder === null) throw invalid(UNSUPPORTED);

	const timeout = AbortSignal.timeout(EXTENSION_LIMITS.skillImportMs);
	const ctx: Context = {
		fetch: deps.fetch,
		signal: deps.signal === undefined ? timeout : AbortSignal.any([timeout, deps.signal]),
	};

	const top = classify(folder.path, await listFolder(ctx, folder));
	if (!top.files.some((file) => file.path === SKILL_FILE)) {
		throw invalid("That folder has no SKILL.md.");
	}
	const nested = await Promise.all(
		top.folders.map(async (entry) => {
			const listing = await listFolder(ctx, { ...folder, path: entry.path });
			const inner = classify(folder.path, listing);
			return {
				files: inner.files,
				skipped: [
					...inner.skipped,
					...inner.folders.map((sub) => relativePath(folder.path, sub.path)),
				],
			};
		}),
	);
	const plan = planDownloads([...top.files, ...nested.flatMap((level) => level.files)]);

	const downloaded = await downloadAll(ctx, plan.download);
	const skillMd = downloaded.find((file) => file.path === SKILL_FILE)?.content;
	if (skillMd === undefined || skillMd === null) {
		throw invalid("SKILL.md isn't UTF-8 text.");
	}
	const parsed = parseSkillMd(skillMd);
	if (!parsed.ok) throw invalid(parsed.message);

	const files: SkillFile[] = [];
	const notText: string[] = [];
	for (const file of downloaded) {
		if (file.path === SKILL_FILE) continue;
		if (file.content === null) notText.push(file.path);
		else files.push({ path: file.path, content: file.content });
	}
	const total = files.reduce((sum, file) => sum + textBytes(file.content), textBytes(skillMd));
	if (total > EXTENSION_LIMITS.skillTotalBytes) throw invalid(tooMuch(total));
	const skipped = [
		...top.skipped,
		...nested.flatMap((level) => level.skipped),
		...plan.skipped,
		...notText,
	];

	return {
		...parsed.skill,
		files: files.toSorted((a, b) => a.path.localeCompare(b.path)),
		sourceUrl: folderUrl(folder),
		skipped: skipped.toSorted(),
	};
};
