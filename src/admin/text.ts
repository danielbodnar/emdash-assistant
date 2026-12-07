/**
 * Splits the person's own message into plain runs and links, for showing it
 * back in the chat. The text is shown exactly as typed or pasted: markdown
 * isn't rendered, so `[label](href)` stays as written and can't hide where a
 * link goes. Only bare http(s) URLs become links, with the URL as the link
 * text, and only when `safeHref` accepts them.
 */
import { safeHref } from "./tool-view.ts";

export type TextSegment =
	| { kind: "text"; text: string }
	| { kind: "link"; text: string; href: string; external: boolean };

const BARE_URL = /https?:\/\/[^\s<>()"'[\]]{1,2000}/g;
// Punctuation that usually ends a sentence rather than a URL.
const TRAILING = /[.,;:!?]+$/;

export const textSegments = (input: string): readonly TextSegment[] => {
	const segments: TextSegment[] = [];
	const pushText = (text: string): void => {
		if (text === "") return;
		const last = segments.at(-1);
		if (last?.kind === "text")
			segments[segments.length - 1] = { kind: "text", text: last.text + text };
		else segments.push({ kind: "text", text });
	};
	let cursor = 0;
	for (const match of input.matchAll(BARE_URL)) {
		const start = match.index;
		const raw = match[0];
		const trailing = TRAILING.exec(raw)?.[0] ?? "";
		const url = raw.slice(0, raw.length - trailing.length);
		pushText(input.slice(cursor, start));
		const target = safeHref(url);
		if (target?.external) segments.push({ kind: "link", text: url, ...target });
		else pushText(url);
		pushText(trailing);
		cursor = start + raw.length;
	}
	pushText(input.slice(cursor));
	return segments;
};
