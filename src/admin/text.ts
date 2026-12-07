/**
 * Splits assistant text into plain runs and links, so markdown links and bare
 * URLs in a reply render as anchors without a markdown renderer. Only hrefs
 * that `safeHref` accepts become links.
 */
import { safeHref } from "./tool-view.ts";

export type TextSegment =
	| { kind: "text"; text: string }
	| { kind: "link"; text: string; href: string; external: boolean };

// [label](href) with no nested brackets, or a bare http(s) URL.
const LINK_PATTERN = /\[([^\]\n]{1,200})\]\(([^)\s]{1,2000})\)|(https?:\/\/[^\s<>()"']{1,2000})/g;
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
	for (const match of input.matchAll(LINK_PATTERN)) {
		const start = match.index;
		const [whole, label, mdHref, bare] = match;
		pushText(input.slice(cursor, start));
		if (label !== undefined && mdHref !== undefined) {
			const target = safeHref(mdHref);
			if (target) segments.push({ kind: "link", text: label, ...target });
			else pushText(label);
			cursor = start + whole.length;
			continue;
		}
		const raw = bare ?? whole;
		const trailing = TRAILING.exec(raw)?.[0] ?? "";
		const url = raw.slice(0, raw.length - trailing.length);
		const target = safeHref(url);
		if (target) segments.push({ kind: "link", text: url, ...target });
		else pushText(url);
		pushText(trailing);
		cursor = start + whole.length;
	}
	pushText(input.slice(cursor));
	return segments;
};
