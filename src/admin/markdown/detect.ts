/**
 * Cheap checks on raw markdown text, run before parsing. They decide when the
 * math renderer is worth loading, whether a fenced block has its closing fence
 * yet, and which fence languages render as plain text.
 */

/** A fenced code block found by `scanFences`. Lines are zero-based. */
export type Fence = {
	readonly language: string;
	readonly closed: boolean;
	readonly startLine: number;
	readonly endLine: number;
};

type Marker = { readonly char: "`" | "~"; readonly length: number };

// Container prefixes (blockquote markers and indentation) come before a fence
// inside quotes and lists. Indented code (four spaces at top level) is rare in
// model output, so the looser match only costs an occasional wrong guess.
const CONTAINER_PREFIX = /^(?:[ \t]*>)*[ \t]*/;
const OPENING_FENCE = /^(`{3,}|~{3,})(.*)$/;

const openingMarker = (line: string): { marker: Marker; info: string } | null => {
	const match = OPENING_FENCE.exec(line.replace(CONTAINER_PREFIX, ""));
	if (!match) return null;
	const run = match[1] ?? "";
	const info = (match[2] ?? "").trim();
	// A backtick fence's info string can't contain a backtick (CommonMark 4.5).
	if (run.startsWith("`") && info.includes("`")) return null;
	return { marker: { char: run.startsWith("`") ? "`" : "~", length: run.length }, info };
};

const closesFence = (line: string, marker: Marker): boolean => {
	const rest = line.replace(CONTAINER_PREFIX, "");
	let run = 0;
	while (rest[run] === marker.char) run += 1;
	return run >= marker.length && rest.slice(run).trim() === "";
};

/** The language named in a fence's info string: its first word, lower-cased. */
export const fenceLanguage = (info: string): string =>
	(info.trim().split(/\s+/)[0] ?? "").toLowerCase();

/** Every fenced code block in `text`, in order. An unclosed fence runs to the end. */
export const scanFences = (text: string): readonly Fence[] => {
	const lines = text.split("\n");
	const fences: Fence[] = [];
	let open: { marker: Marker; language: string; startLine: number } | null = null;
	lines.forEach((line, index) => {
		if (open) {
			if (closesFence(line, open.marker)) {
				fences.push({
					language: open.language,
					closed: true,
					startLine: open.startLine,
					endLine: index,
				});
				open = null;
			}
			return;
		}
		const opening = openingMarker(line);
		if (opening)
			open = {
				marker: opening.marker,
				language: fenceLanguage(opening.info),
				startLine: index,
			};
	});
	if (open !== null) {
		const { language, startLine } = open;
		fences.push({ language, closed: false, startLine, endLine: lines.length - 1 });
	}
	return fences;
};

/**
 * Whether the source of one code block, from its opening fence to its last
 * character, ends with a matching closing fence. Text without an opening fence
 * (indented code) counts as closed: there is nothing left to arrive.
 */
export const fenceIsClosed = (source: string): boolean => {
	const lines = source.split("\n");
	const opening = openingMarker(lines[0] ?? "");
	if (!opening) return true;
	if (lines.length < 2) return false;
	return closesFence(lines[lines.length - 1] ?? "", opening.marker);
};

/** `text` with fenced code blocks and inline code spans blanked out. */
export const stripCode = (text: string): string => {
	const lines = text.split("\n");
	const fenced = new Set<number>();
	for (const fence of scanFences(text)) {
		for (let line = fence.startLine; line <= fence.endLine; line += 1) fenced.add(line);
	}
	return lines
		.map((line, index) => (fenced.has(index) ? "" : line))
		.join("\n")
		.replace(/(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, " ");
};

// Inline `$…$`: an unescaped opening dollar followed by a non-space, and a
// closing dollar preceded by something other than a space or a backslash and
// not followed by a digit. "$5 and $7" doesn't match; "$x^2$" does.
const INLINE_DOLLAR = /(?:^|[^\\$])\$(?:[^\s$\\]|[^\s$][^$\n]*?[^\s\\$])\$(?![\d$])/;
const DISPLAY_DOLLAR = /(?:^|[^\\])\$\$\s*[^\s$][\s\S]*?\$\$/;
const LATEX_INLINE = /\\\([\s\S]+?\\\)/;
const LATEX_DISPLAY = /\\\[[\s\S]+?\\\]/;

/**
 * Whether `text` contains complete math outside code: `$…$`, `$$…$$`, or the
 * LaTeX `\(…\)` and `\[…\]` forms. Escaped dollars (`\$`) don't count, and an
 * unclosed delimiter doesn't count until its partner arrives.
 */
export const hasMath = (text: string): boolean => {
	if (!text.includes("$") && !text.includes("\\(") && !text.includes("\\[")) return false;
	const prose = stripCode(text);
	return (
		DISPLAY_DOLLAR.test(prose) ||
		INLINE_DOLLAR.test(prose) ||
		LATEX_INLINE.test(prose) ||
		LATEX_DISPLAY.test(prose)
	);
};

const PLAIN_LANGUAGES: ReadonlySet<string> = new Set(["", "text", "txt", "plain", "plaintext"]);

/** Whether a fence language should skip the syntax highlighter. */
export const isPlainLanguage = (language: string | undefined): boolean =>
	PLAIN_LANGUAGES.has((language ?? "").toLowerCase());

/** The label shown above a code block. */
export const languageLabel = (language: string | undefined): string =>
	isPlainLanguage(language) ? "Text" : (language ?? "");
