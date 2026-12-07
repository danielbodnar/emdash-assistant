/**
 * HTML → plain text for the model. Pure.
 *
 * Drops what a reader never sees (`script`, `style`, `noscript`, `svg`,
 * `template`, `head`, comments) and the `title`, which `htmlTitle` reads
 * separately. Keeps structure as plain lines (headings as `#` lines, list
 * items as `- ` lines, one line per block), decodes entities and collapses
 * whitespace. It isn't a full HTML parser: it reads tags with regular
 * expressions, which is enough for text a model reads and never renders.
 */

const HIDDEN_ELEMENTS = [
	"script",
	"style",
	"noscript",
	"svg",
	"template",
	"head",
	"title",
] as const;

const BLOCK_ELEMENTS = [
	"address",
	"article",
	"aside",
	"blockquote",
	"dd",
	"details",
	"div",
	"dl",
	"dt",
	"fieldset",
	"figcaption",
	"figure",
	"footer",
	"form",
	"header",
	"hr",
	"main",
	"nav",
	"ol",
	"p",
	"pre",
	"section",
	"summary",
	"table",
	"tbody",
	"thead",
	"tfoot",
	"tr",
	"ul",
] as const;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	ensp: " ",
	emsp: " ",
	thinsp: " ",
	shy: "",
	zwj: "",
	zwnj: "",
	mdash: "—",
	ndash: "–",
	hellip: "…",
	lsquo: "‘",
	rsquo: "’",
	sbquo: "‚",
	ldquo: "“",
	rdquo: "”",
	bdquo: "„",
	laquo: "«",
	raquo: "»",
	lsaquo: "‹",
	rsaquo: "›",
	bull: "•",
	middot: "·",
	copy: "©",
	reg: "®",
	trade: "™",
	deg: "°",
	times: "×",
	divide: "÷",
	plusmn: "±",
	minus: "−",
	frac12: "½",
	frac14: "¼",
	frac34: "¾",
	sect: "§",
	para: "¶",
	dagger: "†",
	euro: "€",
	pound: "£",
	cent: "¢",
	yen: "¥",
	larr: "←",
	rarr: "→",
	uarr: "↑",
	darr: "↓",
	hearts: "♥",
	check: "✓",
};

const REPLACEMENT = "�";

const codePointText = (code: number): string =>
	Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
		? String.fromCodePoint(code)
		: REPLACEMENT;

/** Pure: decodes named (common set) and numeric character references. Unknown names stay as written. */
export const decodeEntities = (text: string): string =>
	text.replace(/&(#x[0-9a-f]{1,8}|#\d{1,9}|[a-z][a-z0-9]{1,31});?/gi, (match, ref: string) => {
		if (ref.startsWith("#x") || ref.startsWith("#X")) {
			return codePointText(Number.parseInt(ref.slice(2), 16));
		}
		if (ref.startsWith("#")) return codePointText(Number.parseInt(ref.slice(1), 10));
		return NAMED_ENTITIES[ref.toLowerCase()] ?? match;
	});

const elementPattern = (names: readonly string[]) =>
	new RegExp(`<(${names.join("|")})\\b[^>]*>[\\s\\S]*?(?:<\\/\\1\\s*>|$)`, "gi");

const HIDDEN = elementPattern(HIDDEN_ELEMENTS);
const COMMENTS = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<![^>]*>|<\?[^>]*>/g;
const HEADING_OPEN = /<h([1-6])\b[^>]*>/gi;
const HEADING_CLOSE = /<\/h[1-6]\s*>/gi;
const LIST_ITEM = /<li\b[^>]*>/gi;
const LINE_BREAK = /<br\b[^>]*>/gi;
const CELL = /<\/?t[dh]\b[^>]*>/gi;
const BLOCK = new RegExp(`<\\/?(?:${BLOCK_ELEMENTS.join("|")})\\b[^>]*>`, "gi");
const ANY_TAG = /<\/?[a-z][^>]*>/gi;
const TITLE = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i;

/** Pure: collapses spaces within lines, trims lines and keeps at most one blank line in a row. */
export const collapseWhitespace = (text: string): string =>
	text
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((line) => line.replace(/[\t\f\v  ]+/g, " ").trim())
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

/** Pure: the text of a page's `<title>`, or null. */
export const htmlTitle = (html: string): string | null => {
	const match = TITLE.exec(html);
	if (match?.[1] === undefined) return null;
	const title = collapseWhitespace(decodeEntities(match[1].replace(ANY_TAG, " "))).replace(
		/\n+/g,
		" ",
	);
	return title === "" ? null : title;
};

/** Pure: a fragment's text on one line, tags dropped and entities decoded. For search snippets. */
export const inlineText = (html: string): string =>
	collapseWhitespace(decodeEntities(html.replace(COMMENTS, "").replace(ANY_TAG, ""))).replace(
		/\s*\n+\s*/g,
		" ",
	);

/** Pure: readable text of an HTML document or fragment. */
export const htmlToText = (html: string): string => {
	const structured = html
		.replace(COMMENTS, "")
		.replace(HIDDEN, "\n")
		.replace(HEADING_OPEN, (_tag, level: string) => `\n\n${"#".repeat(Number(level))} `)
		.replace(HEADING_CLOSE, "\n\n")
		.replace(LIST_ITEM, "\n- ")
		.replace(LINE_BREAK, "\n")
		.replace(CELL, " ")
		.replace(BLOCK, "\n")
		.replace(ANY_TAG, "");
	return collapseWhitespace(decodeEntities(structured))
		.split("\n")
		.filter((line) => line !== "-" && !/^#{1,6}$/.test(line))
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
};
