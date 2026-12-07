/**
 * Tool-call parts as the chat page shows them: a title, a phase, a short
 * argument summary, links found in the result, and the approval question for
 * tools that change the live site or the repo.
 *
 * While a gated call waits for approval, the view carries its full input
 * (`detail`): every file path and its contents for a code change, and a link
 * to the entry for publish and unpublish, and the whole input as JSON for an
 * MCP or plugin tool. A gated call whose input can't be shown in full can't
 * be approved here.
 */
import { ADMIN_BASE } from "./api.ts";
import { APPROVAL_REQUIRED, TOOL_NAMES } from "../types.ts";
import type { ToolName } from "../types.ts";

/** The fields of an assistant-ui tool-call part this view reads. */
export interface ToolPartInput {
	toolName: string;
	args: unknown;
	result?: unknown;
	isError?: boolean | undefined;
	approval?:
		| {
				id: string;
				approved?: boolean | undefined;
				reason?: string | undefined;
				resolution?: "cancelled" | "expired" | undefined;
		  }
		| undefined;
}

export type ToolPhase =
	| "running"
	| "awaiting-approval"
	| "approved"
	| "denied"
	| "cancelled"
	| "done"
	| "error";

export interface ToolLink {
	label: string;
	href: string;
	/** Opens outside the admin, e.g. a pull request. */
	external: boolean;
}

export interface ToolArg {
	name: string;
	value: string;
}

export interface ToolView {
	toolName: string;
	title: string;
	phase: ToolPhase;
	statusLabel: string;
	/** Whether the tool can change the live site or the repo. */
	gated: boolean;
	args: readonly ToolArg[];
	links: readonly ToolLink[];
	/** Error or refusal text, when there is one. */
	message: string | null;
	/** The question to put to the user while the phase is awaiting-approval. */
	question: string | null;
	/** The full input of a gated call while it awaits approval. */
	detail: ApprovalDetail | null;
	/** False when a gated call's input can't be shown in full, so it mustn't be approved. */
	approvable: boolean;
}

export interface ProposedFileView {
	path: string;
	content: string;
	lines: number;
}

export type ApprovalDetail =
	| {
			kind: "code";
			title: string;
			body: string;
			files: readonly ProposedFileView[];
			/** What happens as soon as the call runs, before anyone merges. */
			notice: string;
	  }
	| {
			kind: "entry";
			collection: string;
			id: string;
			/** The title the call names; publish refuses when it doesn't match the entry. */
			title: string | null;
			/** The revision being published; publish refuses any other. Null for unpublish. */
			rev: string | null;
	  }
	| {
			/** An MCP or plugin tool: its whole input, as formatted JSON. */
			kind: "input";
			json: string;
	  };

/** Longest input, as formatted JSON, an approval card shows. Larger calls can't be approved. */
export const MAX_INPUT_DETAIL_CHARS = 20_000;

export const CODE_CHANGE_NOTICE =
	"Approving pushes a new branch. That can start CI and a preview build and deploy straight away, " +
	"running the proposed code with the repository's build settings. Nothing reaches production until " +
	"someone merges the pull request.";

const TITLES: Record<ToolName, string> = {
	listCollections: "List collections",
	getSchema: "Read collection schema",
	searchContent: "Search content",
	getEntry: "Read entry",
	listMenus: "List menus",
	listTerms: "List taxonomy terms",
	draftEntry: "Save draft",
	publishEntry: "Publish entry",
	unpublishEntry: "Unpublish entry",
	listSiteFiles: "List site files",
	readSiteFile: "Read site file",
	proposeCodeChange: "Propose code change",
};

const STATUS_LABELS: Record<ToolPhase, string> = {
	running: "Running",
	"awaiting-approval": "Needs approval",
	approved: "Approved",
	denied: "Not approved",
	cancelled: "Cancelled",
	done: "Done",
	error: "Failed",
};

const isToolName = (name: string): name is ToolName =>
	(TOOL_NAMES as readonly string[]).includes(name);

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string | null =>
	typeof value === "string" && value.trim() !== "" ? value.trim() : null;

export const truncate = (text: string, max: number): string =>
	text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;

export const toolTitle = (toolName: string): string =>
	isToolName(toolName) ? TITLES[toolName] : toolName;

export const toolPhase = (part: ToolPartInput): ToolPhase => {
	const approval = part.approval;
	if (approval?.resolution) return "cancelled";
	if (approval && approval.approved === undefined) return "awaiting-approval";
	if (approval?.approved === false) return "denied";
	if (part.isError) return "error";
	if (part.result !== undefined) return "done";
	if (approval?.approved === true) return "approved";
	return "running";
};

const MAX_ARGS = 6;
const MAX_ARG_LENGTH = 80;

/** One line per top-level argument. Nested values are counted, not printed. */
export const summarizeArgs = (args: unknown): readonly ToolArg[] => {
	if (!isRecord(args)) return [];
	return Object.entries(args)
		.filter(([, value]) => value !== undefined && value !== null && value !== "")
		.slice(0, MAX_ARGS)
		.map(([name, value]) => {
			if (Array.isArray(value)) {
				return { name, value: `${value.length} ${value.length === 1 ? "item" : "items"}` };
			}
			if (isRecord(value)) {
				const count = Object.keys(value).length;
				return { name, value: `${count} ${count === 1 ? "field" : "fields"}` };
			}
			return { name, value: truncate(String(value), MAX_ARG_LENGTH) };
		});
};

/**
 * Accepts an origin-relative path ("/_emdash/admin/...") or an absolute http(s)
 * URL. Returns null for anything else (protocol-relative, javascript:, data:).
 */
export const safeHref = (href: string): { href: string; external: boolean } | null => {
	const trimmed = href.trim();
	if (trimmed.startsWith("/")) {
		if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return null;
		return { href: trimmed, external: false };
	}
	try {
		const url = new URL(trimmed);
		if (url.protocol !== "https:" && url.protocol !== "http:") return null;
		if (url.username || url.password) return null;
		return { href: url.href, external: true };
	} catch {
		return null;
	}
};

const MAX_LINKS = 8;
const MAX_DEPTH = 3;
const MAX_LABEL = 80;

/** Pure: whether `href` is an origin-relative path inside the admin. */
export const isAdminPath = (href: string): boolean => {
	const target = safeHref(href);
	return (
		target !== null &&
		!target.external &&
		(target.href === ADMIN_BASE || target.href.startsWith(`${ADMIN_BASE}/`))
	);
};

/**
 * One link from a result object. `builtIn` is false for MCP, plugin and web
 * tools, whose results anyone outside the site can shape: their `adminUrl` is
 * ignored, only absolute links count, and each is labelled with its host, so
 * a result can't dress a link up as an admin page.
 */
const linkFrom = (value: Record<string, unknown>, builtIn: boolean): ToolLink | null => {
	const adminUrl = builtIn ? str(value["adminUrl"]) : null;
	if (adminUrl) {
		if (!isAdminPath(adminUrl)) return null;
		const label =
			str(value["title"]) ?? str(value["slug"]) ?? str(value["id"]) ?? "Open in the admin";
		return { label: truncate(label, MAX_LABEL), href: adminUrl, external: false };
	}
	const url = str(value["url"]) ?? str(value["htmlUrl"]) ?? str(value["html_url"]);
	if (url) {
		const target = safeHref(url);
		if (!target) return null;
		if (!builtIn) {
			return target.external ? { label: new URL(target.href).host, ...target } : null;
		}
		const number = value["number"];
		const label =
			typeof number === "number"
				? `Pull request #${number}`
				: (str(value["title"]) ?? (target.external ? new URL(target.href).host : target.href));
		return { label: truncate(label, MAX_LABEL), ...target };
	}
	return null;
};

/**
 * Links to entries (`adminUrl`) and pull requests (`url`) anywhere near the
 * top of a result. `builtIn` says whether the result came from one of the
 * assistant's own tools.
 */
export const extractLinks = (result: unknown, builtIn = true): readonly ToolLink[] => {
	const links: ToolLink[] = [];
	const seen = new Set<string>();
	const visit = (value: unknown, depth: number): void => {
		if (links.length >= MAX_LINKS || depth > MAX_DEPTH) return;
		if (Array.isArray(value)) {
			for (const item of value) visit(item, depth + 1);
			return;
		}
		if (!isRecord(value)) return;
		const link = linkFrom(value, builtIn);
		if (link && !seen.has(link.href)) {
			seen.add(link.href);
			links.push(link);
		}
		for (const child of Object.values(value)) {
			if (typeof child === "object" && child !== null) visit(child, depth + 1);
		}
	};
	visit(result, 0);
	return links;
};

const MAX_MESSAGE = 300;

const errorText = (result: unknown): string | null => {
	if (typeof result === "string") return str(result);
	if (isRecord(result)) return str(result["error"]) ?? str(result["message"]);
	return null;
};

const target = (args: unknown): string => {
	if (!isRecord(args)) return "this entry";
	const collection = str(args["collection"]);
	const id = str(args["id"]) ?? str(args["slug"]);
	if (collection && id) return `"${truncate(id, 60)}" in ${collection}`;
	return id ? `"${truncate(id, 60)}"` : "this entry";
};

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The proposal's full input, or null when any part of it isn't the expected shape. */
export const proposalDetail = (args: unknown): Extract<ApprovalDetail, { kind: "code" }> | null => {
	if (!isRecord(args) || typeof args["title"] !== "string" || !Array.isArray(args["files"])) {
		return null;
	}
	const body = args["body"] ?? "";
	if (typeof body !== "string") return null;
	const files: ProposedFileView[] = [];
	for (const file of args["files"]) {
		if (
			!isRecord(file) ||
			typeof file["path"] !== "string" ||
			typeof file["content"] !== "string"
		) {
			return null;
		}
		files.push({
			path: file["path"],
			content: file["content"],
			lines: file["content"] === "" ? 0 : file["content"].split("\n").length,
		});
	}
	if (files.length === 0) return null;
	return { kind: "code", title: args["title"], body, files, notice: CODE_CHANGE_NOTICE };
};

export const entryDetail = (args: unknown): Extract<ApprovalDetail, { kind: "entry" }> | null => {
	if (!isRecord(args)) return null;
	const collection = str(args["collection"]);
	const id = str(args["id"]);
	if (!collection || !id) return null;
	return {
		kind: "entry",
		collection,
		id,
		title: typeof args["title"] === "string" ? args["title"] : null,
		rev: str(args["rev"]),
	};
};

/** Admin edit link for an entry: /content/$collection/$id. */
export const entryEditLink = (collection: string, id: string): ToolLink | null => {
	const href = safeHref(
		`${ADMIN_BASE}/content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`,
	);
	return href ? { label: "Open the entry", ...href, external: false } : null;
};

/**
 * The whole input of an MCP or plugin call as formatted JSON, or null when it
 * can't be serialized or is longer than MAX_INPUT_DETAIL_CHARS.
 */
export const inputDetail = (args: unknown): Extract<ApprovalDetail, { kind: "input" }> | null => {
	let json: string | undefined;
	try {
		json = JSON.stringify(args ?? {}, null, 2);
	} catch {
		return null;
	}
	if (json === undefined || json.length > MAX_INPUT_DETAIL_CHARS) return null;
	return { kind: "input", json };
};

export const approvalDetail = (toolName: string, args: unknown): ApprovalDetail | null => {
	switch (toolName) {
		case "proposeCodeChange":
			return proposalDetail(args);
		case "publishEntry":
		case "unpublishEntry":
			return entryDetail(args);
		default:
			return isToolName(toolName) ? null : inputDetail(args);
	}
};

export const approvalQuestion = (toolName: string, args: unknown): string => {
	switch (toolName) {
		case "publishEntry": {
			const detail = entryDetail(args);
			if (detail?.rev && detail.title !== null) {
				const name =
					detail.title.trim() === ""
						? `"${truncate(detail.id, 60)}"`
						: `"${truncate(detail.title, 80)}"`;
				return `Publish ${name} in ${detail.collection}, revision ${truncate(detail.rev, 40)}, to the live site?`;
			}
			return `Publish ${target(args)} to the live site?`;
		}
		case "unpublishEntry":
			return `Take ${target(args)} off the live site?`;
		case "proposeCodeChange": {
			const detail = proposalDetail(args);
			if (detail === null) return "Open a pull request with this change?";
			return `Push ${plural(detail.files.length, "file", "files")} to a new branch and open a pull request: "${truncate(detail.title, 80)}"?`;
		}
		default:
			return `Run ${toolTitle(toolName)}?`;
	}
};

const UNSHOWABLE =
	"This change can't be shown in full, so it can't be approved here. Deny it and ask again.";

export const toolView = (part: ToolPartInput): ToolView => {
	const phase = toolPhase(part);
	const builtIn = isToolName(part.toolName);
	// Built-in tools are gated by name. Any other tool that asks for approval
	// (MCP or plugin) is gated by the endpoint, and the request shows it.
	const gated = builtIn
		? APPROVAL_REQUIRED.has(part.toolName as ToolName)
		: part.approval !== undefined;
	const awaiting = phase === "awaiting-approval";
	const detail = awaiting && gated ? approvalDetail(part.toolName, part.args) : null;
	// A code change is approvable only when every path and its contents can be shown;
	// a publish only when it names the revision and title the user is approving;
	// an MCP or plugin call only when its whole input can be shown.
	const unshowable =
		(part.toolName === "proposeCodeChange" && detail === null) ||
		(part.toolName === "publishEntry" &&
			(detail?.kind !== "entry" || detail.rev === null || detail.title === null)) ||
		(!builtIn && detail === null);
	const approvable = !(awaiting && unshowable);
	const entryLink = detail?.kind === "entry" ? entryEditLink(detail.collection, detail.id) : null;
	const message = (() => {
		if (phase === "denied") {
			const reason = str(part.approval?.reason);
			return reason
				? `Not approved: ${truncate(reason, MAX_MESSAGE)}`
				: "Not approved. Nothing changed.";
		}
		if (phase === "cancelled") return "The request was cancelled. Nothing changed.";
		if (phase === "error")
			return truncate(errorText(part.result) ?? "The tool failed.", MAX_MESSAGE);
		if (!approvable) return UNSHOWABLE;
		return null;
	})();
	const links = (() => {
		if (phase === "done") return extractLinks(part.result, builtIn);
		return entryLink ? [entryLink] : [];
	})();
	return {
		toolName: part.toolName,
		title: toolTitle(part.toolName),
		phase,
		statusLabel: STATUS_LABELS[phase],
		gated,
		// The code and input details show the whole input, so the summary would only repeat it.
		args: detail?.kind === "code" || detail?.kind === "input" ? [] : summarizeArgs(part.args),
		links,
		message,
		question: awaiting ? approvalQuestion(part.toolName, part.args) : null,
		detail,
		approvable,
	};
};
