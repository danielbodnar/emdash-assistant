/**
 * Fetches a bundle manifest from an https URL an admin entered, through
 * safeFetch: public hosts only, every redirect re-checked, no credentials,
 * a byte cap and a time limit. Messages are safe to show.
 */
import { decodeUtf8, safeFetch } from "../net/safe-fetch.ts";
import { EXTENSION_LIMITS, type BundleManifest } from "../types.ts";
import { parseManifest, tooLargeMessage } from "./manifest.ts";

export interface FetchManifestDeps {
	fetch: typeof fetch;
	signal?: AbortSignal;
}

export type FetchManifestResult =
	| { ok: true; manifest: BundleManifest; url: string }
	| { ok: false; message: string };

export const fetchManifest = async (
	url: string,
	deps: FetchManifestDeps,
): Promise<FetchManifestResult> => {
	const result = await safeFetch(url, {
		fetch: deps.fetch,
		maxBytes: EXTENSION_LIMITS.bundleManifestBytes,
		timeoutMs: EXTENSION_LIMITS.bundleFetchMs,
		headers: { Accept: "application/json" },
		...(deps.signal === undefined ? {} : { signal: deps.signal }),
	});
	if (!result.ok) {
		const message =
			result.reason === "status" && result.status !== undefined
				? `The manifest URL answered with status ${result.status}.`
				: result.message;
		return { ok: false, message };
	}
	if (result.truncated) return { ok: false, message: tooLargeMessage() };
	const text = decodeUtf8(result.bytes);
	if (text === null) return { ok: false, message: "The manifest isn't UTF-8 text." };
	const parsed = parseManifest(text.replace(/^﻿/, ""));
	return parsed.ok ? { ok: true, manifest: parsed.manifest, url: result.url } : parsed;
};
