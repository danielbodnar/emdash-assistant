/**
 * Pure: the web addresses readPage may open without a person in the loop.
 *
 * Text the model reads (pages, MCP results, skills) can carry injected
 * instructions, and a URL the model builds can carry data out in its path or
 * query. So readPage opens only addresses that already appear, exactly, in
 * what the person wrote or in what a search tool returned. A URL the model
 * put together itself never matches.
 */
import type { ModelMessage } from "ai";

/** Longest text scanned per part, so a huge result can't make this slow. */
const SCAN_CHARS = 200_000;

const URL_PATTERN = /https?:\/\/[^\s<>"'`\\]+/gi;

/** Pure: an address as compared here: parsed, without its fragment. Null when it isn't one. */
export const normalizeUrl = (value: string): string | null => {
	try {
		const url = new URL(value);
		if (url.protocol !== "https:" && url.protocol !== "http:") return null;
		url.hash = "";
		return url.href;
	} catch {
		return null;
	}
};

/** Trailing punctuation that ends a sentence rather than the address. */
const trimEnd = (value: string): string => value.replace(/[.,;:!?)\]}]+$/, "");

/** Pure: every http(s) address written in `text`, normalized. */
export const urlsIn = (text: string): string[] =>
	[...text.slice(0, SCAN_CHARS).matchAll(URL_PATTERN)].flatMap((match) => {
		const raw = match[0];
		const candidates = [raw, trimEnd(raw)];
		return candidates.map(normalizeUrl).filter((url): url is string => url !== null);
	});

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const stringify = (value: unknown): string => {
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value) ?? "";
	} catch {
		return "";
	}
};

/** Pure: the text of a message's parts of one kind. */
const userText = (message: ModelMessage): string[] => {
	if (message.role !== "user") return [];
	if (typeof message.content === "string") return [message.content];
	return message.content.flatMap((part) =>
		part.type === "text" && typeof part.text === "string" ? [part.text] : [],
	);
};

const searchResults = (message: ModelMessage, searchTools: ReadonlySet<string>): string[] => {
	if (message.role !== "tool" && message.role !== "assistant") return [];
	if (typeof message.content === "string") return [];
	return (message.content as readonly unknown[]).flatMap((part) =>
		isRecord(part) &&
		part.type === "tool-result" &&
		typeof part.toolName === "string" &&
		searchTools.has(part.toolName)
			? [stringify(part.output)]
			: [],
	);
};

/**
 * Pure: the addresses the person wrote in the conversation, and the ones
 * search tools named in `searchTools` returned.
 */
export const knownUrls = (
	messages: readonly ModelMessage[],
	searchTools: ReadonlySet<string>,
): Set<string> =>
	new Set(
		messages.flatMap((message) =>
			[...userText(message), ...searchResults(message, searchTools)].flatMap(urlsIn),
		),
	);

/** Pure: whether readPage may open `url` given the conversation so far. */
export const isKnownUrl = (
	url: string,
	messages: readonly ModelMessage[],
	searchTools: ReadonlySet<string>,
): boolean => {
	const normalized = normalizeUrl(url.trim());
	return normalized !== null && knownUrls(messages, searchTools).has(normalized);
};
