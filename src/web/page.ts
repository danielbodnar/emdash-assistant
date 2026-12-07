/**
 * readPage: a public web page as text for the model.
 *
 * The URL must pass `checkPublicUrl` with http or https before anything is
 * sent. With a Cloudflare account id and API token on the Worker, the page is
 * rendered by Browser Rendering's markdown endpoint; the redirects the browser
 * followed are checked with the same policy. Without them, or when Browser
 * Rendering refuses the token or fails, the page is fetched with `safeFetch`
 * (no credentials, each redirect re-checked, at most three) and its HTML is
 * turned into text. A Browser Rendering timeout doesn't fall back: a page that
 * slow wouldn't load in time on the second try either.
 *
 * Messages are fixed and safe to show. They never echo the URL, the token or
 * a response body.
 */
import { decodeUtf8, readCapped, safeFetch } from "../net/safe-fetch.ts";
import { checkPublicUrl, type UrlScheme } from "../net/url-policy.ts";
import { EXTENSION_LIMITS, type ExtensionLogger, type ResolvedAssistantOptions } from "../types.ts";
import { htmlTitle, htmlToText } from "./html-text.ts";

const SCHEMES: readonly UrlScheme[] = ["http:", "https:"];
const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const TITLE_CHARS = 300;

export type PageVia = "browser-rendering" | "fetch";

export interface PageText {
	/** Final URL, after redirects. */
	url: string;
	title?: string;
	text: string;
	/** Whether the page was longer than the limits and the text was cut. */
	truncated: boolean;
	via: PageVia;
}

export type ReadPageResult = ({ ok: true } & PageText) | { ok: false; message: string };

export interface ReadPageDeps {
	env: Record<string, unknown>;
	options: Pick<ResolvedAssistantOptions, "cloudflare">;
	fetch: typeof fetch;
	signal?: AbortSignal;
	log?: ExtensionLogger;
	/** Defaults to EXTENSION_LIMITS; tests lower them. */
	limits?: Partial<Record<"pageFetchBytes" | "pageTextChars" | "pageFetchMs", number>>;
}

export const PAGE_MESSAGES = {
	redirect: "The page redirected to an address that isn't allowed.",
	status: "The page answered with an error.",
	timeout: "The page took too long to answer.",
	notText: "That page isn't text or HTML, so it can't be read.",
	empty: "The page has no readable text.",
} as const;

interface BrowserRenderingAuth {
	accountId: string;
	token: string;
}

const envString = (env: Record<string, unknown>, name: string): string | null => {
	const value = env[name];
	return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
};

/** Pure: Browser Rendering credentials from the Worker env, or null when either is missing. */
export const browserRenderingAuth = (
	env: Record<string, unknown>,
	options: Pick<ResolvedAssistantOptions, "cloudflare">,
): BrowserRenderingAuth | null => {
	const accountId = envString(env, options.cloudflare.accountIdEnv);
	const token = envString(env, options.cloudflare.apiTokenEnv);
	if (accountId === null || token === null || !ACCOUNT_ID.test(accountId)) return null;
	return { accountId, token };
};

/** Pure: whether readPage can use Browser Rendering. */
export const browserRenderingConfigured = (
	env: Record<string, unknown>,
	options: Pick<ResolvedAssistantOptions, "cloudflare">,
): boolean => browserRenderingAuth(env, options) !== null;

/** Pure: cuts text to `max` characters without splitting a surrogate pair. */
export const cutText = (text: string, max: number): { text: string; cut: boolean } => {
	if (text.length <= max) return { text, cut: false };
	let end = max;
	const last = text.charCodeAt(end - 1);
	if (last >= 0xd800 && last <= 0xdbff) end -= 1;
	return { text: text.slice(0, end).trimEnd(), cut: true };
};

/** Pure: the note added to text that was cut. */
export const cutNote = (max: number): string =>
	`\n\n[The page is longer than this; the text was cut at ${max} characters.]`;

const finish = (
	url: string,
	title: string | null,
	raw: string,
	alreadyCut: boolean,
	via: PageVia,
	maxChars: number,
): ReadPageResult => {
	if (raw.trim() === "") return { ok: false, message: PAGE_MESSAGES.empty };
	const { text, cut } = cutText(raw, maxChars);
	const truncated = cut || alreadyCut;
	const clipped = title === null ? null : cutText(title, TITLE_CHARS).text;
	return {
		ok: true,
		url,
		...(clipped === null || clipped === "" ? {} : { title: clipped }),
		text: truncated ? `${text}${cutNote(maxChars)}` : text,
		truncated,
		via,
	};
};

type MediaKind = "html" | "text" | "other";

/** Pure: how to read a response body, from its Content-Type (or the body itself when there's none). */
export const mediaKind = (contentType: string | null, head: string): MediaKind => {
	const type = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
	if (type === "text/html" || type === "application/xhtml+xml") return "html";
	if (type.startsWith("text/")) return "text";
	if (type === "") return /^\s*</.test(head) ? "html" : "text";
	return "other";
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

type RenderOutcome =
	| { kind: "page"; result: ReadPageResult }
	| { kind: "fallback"; status: number | null }
	| { kind: "timeout" };

/** Every URL Browser Rendering says it visited, so each can be checked like a redirect. */
const visitedUrls = (meta: Record<string, unknown>): string[] => {
	const chain = Array.isArray(meta.redirectChain) ? meta.redirectChain.filter(isRecord) : [];
	const urls = chain.map((hop) => hop.url).filter((url): url is string => typeof url === "string");
	return typeof meta.finalUrl === "string" ? [...urls, meta.finalUrl] : urls;
};

const viaBrowserRendering = async (
	url: string,
	auth: BrowserRenderingAuth,
	deps: ReadPageDeps,
	limits: Required<NonNullable<ReadPageDeps["limits"]>>,
): Promise<RenderOutcome> => {
	const timeout = AbortSignal.timeout(limits.pageFetchMs);
	const signal = deps.signal === undefined ? timeout : AbortSignal.any([timeout, deps.signal]);
	let response: Response;
	try {
		response = await deps.fetch(
			`https://api.cloudflare.com/client/v4/accounts/${auth.accountId}/browser-rendering/markdown`,
			{
				method: "POST",
				headers: {
					Authorization: `Bearer ${auth.token}`,
					"Content-Type": "application/json",
					Accept: "application/json",
				},
				body: JSON.stringify({ url }),
				redirect: "manual",
				signal,
			},
		);
	} catch {
		return timeout.aborted ? { kind: "timeout" } : { kind: "fallback", status: null };
	}
	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		return { kind: "fallback", status: response.status };
	}
	let body: unknown;
	try {
		const { bytes, truncated } = await readCapped(response.body, limits.pageFetchBytes);
		const decoded = truncated ? null : decodeUtf8(bytes);
		if (decoded === null) return { kind: "fallback", status: response.status };
		body = JSON.parse(decoded);
	} catch {
		return timeout.aborted ? { kind: "timeout" } : { kind: "fallback", status: response.status };
	}
	if (!isRecord(body) || body.success !== true || typeof body.result !== "string") {
		return { kind: "fallback", status: response.status };
	}
	const meta = isRecord(body.meta) ? body.meta : {};
	const visited = visitedUrls(meta);
	if (visited.some((visit) => !checkPublicUrl(visit, { schemes: SCHEMES }).ok)) {
		return { kind: "page", result: { ok: false, message: PAGE_MESSAGES.redirect } };
	}
	if (typeof meta.status === "number" && meta.status >= 400) {
		return { kind: "page", result: { ok: false, message: PAGE_MESSAGES.status } };
	}
	const finalUrl = typeof meta.finalUrl === "string" ? meta.finalUrl : url;
	const title =
		typeof meta.title === "string" && meta.title.trim() !== "" ? meta.title.trim() : null;
	return {
		kind: "page",
		result: finish(
			finalUrl,
			title,
			body.result.trim(),
			false,
			"browser-rendering",
			limits.pageTextChars,
		),
	};
};

const viaFetch = async (
	url: string,
	deps: ReadPageDeps,
	limits: Required<NonNullable<ReadPageDeps["limits"]>>,
): Promise<ReadPageResult> => {
	const fetched = await safeFetch(url, {
		fetch: deps.fetch,
		schemes: SCHEMES,
		maxBytes: limits.pageFetchBytes,
		timeoutMs: limits.pageFetchMs,
		...(deps.signal === undefined ? {} : { signal: deps.signal }),
		headers: { Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,text/*;q=0.8" },
	});
	if (!fetched.ok) {
		return {
			ok: false,
			message: fetched.reason === "redirect" ? PAGE_MESSAGES.redirect : fetched.message,
		};
	}
	const decoded =
		decodeUtf8(fetched.bytes, fetched.truncated) ??
		new TextDecoder("utf-8").decode(fetched.bytes, { stream: fetched.truncated });
	const kind = mediaKind(fetched.contentType, decoded.slice(0, 512));
	if (kind === "other") return { ok: false, message: PAGE_MESSAGES.notText };
	const text = kind === "html" ? htmlToText(decoded) : decoded.trim();
	const title = kind === "html" ? htmlTitle(decoded) : null;
	return finish(fetched.url, title, text, fetched.truncated, "fetch", limits.pageTextChars);
};

export const readPage = async (url: string, deps: ReadPageDeps): Promise<ReadPageResult> => {
	const checked = checkPublicUrl(url, { schemes: SCHEMES });
	if (!checked.ok) return { ok: false, message: checked.message };
	const limits = {
		pageFetchBytes: deps.limits?.pageFetchBytes ?? EXTENSION_LIMITS.pageFetchBytes,
		pageTextChars: deps.limits?.pageTextChars ?? EXTENSION_LIMITS.pageTextChars,
		pageFetchMs: deps.limits?.pageFetchMs ?? EXTENSION_LIMITS.pageFetchMs,
	};
	const auth = browserRenderingAuth(deps.env, deps.options);
	if (auth !== null) {
		const rendered = await viaBrowserRendering(checked.url.href, auth, deps, limits);
		if (rendered.kind === "page") return rendered.result;
		if (rendered.kind === "timeout") return { ok: false, message: PAGE_MESSAGES.timeout };
		deps.log?.warn("web.read-page.browser-rendering-fallback", { status: rendered.status });
	}
	return viaFetch(checked.url.href, deps, limits);
};
