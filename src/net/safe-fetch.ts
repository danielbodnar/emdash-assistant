/**
 * GET a URL that someone else chose (a web page, a bundle manifest, a skill
 * file) without letting it reach private hosts or carry credentials.
 *
 * Every URL, including each redirect target, passes `checkPublicUrl` before a
 * request is made. Redirects are followed by hand, at most `maxRedirects`
 * times. Requests send no cookies and no auth headers. The body is read up to
 * `maxBytes` and the rest is dropped. The whole call, redirects included, is
 * bounded by `timeoutMs` and by the caller's signal.
 *
 * Results carry fixed messages that are safe to show and never echo the URL
 * or the response body.
 */
import { checkPublicUrl, type UrlScheme } from "./url-policy.ts";

export interface SafeFetchOptions {
	fetch: typeof fetch;
	maxBytes: number;
	timeoutMs: number;
	/** Defaults to https only. */
	schemes?: readonly UrlScheme[];
	/** Defaults to 3. */
	maxRedirects?: number;
	signal?: AbortSignal;
	/** Plain request headers such as Accept. Authorization and Cookie are dropped. */
	headers?: Readonly<Record<string, string>>;
}

export type SafeFetchFailure =
	| "url"
	| "redirect"
	| "too-many-redirects"
	| "timeout"
	| "network"
	| "status";

export type SafeFetchResult =
	| {
			ok: true;
			status: number;
			/** Final URL after redirects. */
			url: string;
			contentType: string | null;
			bytes: Uint8Array;
			/** Whether the body was longer than maxBytes. */
			truncated: boolean;
	  }
	| { ok: false; reason: SafeFetchFailure; status?: number; message: string };

const DEFAULT_REDIRECTS = 3;
const BLOCKED_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);

const fail = (reason: SafeFetchFailure, message: string, status?: number): SafeFetchResult =>
	status === undefined ? { ok: false, reason, message } : { ok: false, reason, status, message };

/** Pure: request headers with credential headers removed. */
export const plainHeaders = (
	headers: Readonly<Record<string, string>> = {},
): Record<string, string> =>
	Object.fromEntries(
		Object.entries(headers).filter(([name]) => !BLOCKED_HEADERS.has(name.toLowerCase())),
	);

/** Reads a body up to `maxBytes`, then cancels the rest. */
export const readCapped = async (
	body: ReadableStream<Uint8Array> | null,
	maxBytes: number,
): Promise<{ bytes: Uint8Array; truncated: boolean }> => {
	if (body === null) return { bytes: new Uint8Array(0), truncated: false };
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	let truncated = false;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		const room = maxBytes - size;
		if (value.byteLength > room) {
			chunks.push(value.subarray(0, room));
			size += room;
			truncated = true;
			await reader.cancel().catch(() => undefined);
			break;
		}
		chunks.push(value);
		size += value.byteLength;
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return { bytes, truncated };
};

/** Pure: UTF-8 text, or null when the bytes aren't valid UTF-8. A cut final character is dropped. */
export const decodeUtf8 = (bytes: Uint8Array, truncated = false): string | null => {
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: truncated });
	} catch {
		return null;
	}
};

const isRedirect = (status: number): boolean => status >= 300 && status < 400 && status !== 304;

export const safeFetch = async (
	input: string,
	options: SafeFetchOptions,
): Promise<SafeFetchResult> => {
	const schemes = options.schemes ?? ["https:"];
	const maxRedirects = options.maxRedirects ?? DEFAULT_REDIRECTS;
	const timeout = AbortSignal.timeout(options.timeoutMs);
	const signal =
		options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal]);
	const headers = plainHeaders(options.headers);

	let current = checkPublicUrl(input, { schemes });
	if (!current.ok) return fail("url", current.message);

	for (let hop = 0; ; hop++) {
		let response: Response;
		try {
			response = await options.fetch(current.url.href, {
				method: "GET",
				headers,
				redirect: "manual",
				credentials: "omit",
				signal,
			});
		} catch {
			return signal.aborted
				? fail("timeout", "The page took too long to answer.")
				: fail("network", "The page couldn't be reached.");
		}
		if (isRedirect(response.status)) {
			await response.body?.cancel().catch(() => undefined);
			if (hop >= maxRedirects)
				return fail("too-many-redirects", "The page redirected too many times.");
			const location = response.headers.get("location");
			if (location === null) return fail("redirect", "The page sent a redirect without a target.");
			let next: URL;
			try {
				next = new URL(location, current.url);
			} catch {
				return fail("redirect", "The page redirected to an invalid address.");
			}
			const checked = checkPublicUrl(next, { schemes });
			if (!checked.ok)
				return fail("redirect", "The page redirected to an address that isn't allowed.");
			current = checked;
			continue;
		}
		if (!response.ok) {
			await response.body?.cancel().catch(() => undefined);
			return fail("status", "The page answered with an error.", response.status);
		}
		try {
			const { bytes, truncated } = await readCapped(response.body, options.maxBytes);
			return {
				ok: true,
				status: response.status,
				url: current.url.href,
				contentType: response.headers.get("content-type"),
				bytes,
				truncated,
			};
		} catch {
			return signal.aborted
				? fail("timeout", "The page took too long to answer.")
				: fail("network", "The page couldn't be read.");
		}
	}
};
