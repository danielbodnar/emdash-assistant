/**
 * Which URLs in an assistant reply may become links or images.
 *
 * Links may use http, https or mailto, or be relative to the admin's own
 * origin. Images may come only from https. Anything else renders without a
 * link or as its alt text, so a reply can't run script through `javascript:`,
 * embed a `data:` document, or make the browser fetch over plain http.
 *
 * An allowed image still doesn't load by itself. A reply can be steered by
 * text it read (a web page, an MCP result, a skill), and an image URL with
 * data in its query would send that data out the moment it rendered. So each
 * image shows as a button naming its host, and loads only when clicked.
 */

const LINK_SCHEMES: ReadonlySet<string> = new Set(["http", "https", "mailto"]);
const SCHEME = /^([a-z][a-z0-9+.-]*):/i;

const STRIPPED_ANYWHERE = /[\t\n\r]/g;
// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const STRIPPED_AT_ENDS = /^[\u0000-\u001f ]+|[\u0000-\u001f ]+$/g;

/**
 * Removes the characters a browser drops before parsing a URL: ASCII tab and
 * newline anywhere, and C0 controls and spaces at either end. Without this,
 * `java\tscript:` would slip past the scheme check.
 */
export const normalizeUrl = (url: string): string =>
	url.replace(STRIPPED_ANYWHERE, "").replace(STRIPPED_AT_ENDS, "");

const scheme = (url: string): string | null => SCHEME.exec(url)?.[1]?.toLowerCase() ?? null;

const parses = (url: string): boolean => URL.canParse(url);

/**
 * A URL that leaves the current origin without a scheme: `//host`, and the
 * backslash spellings browsers treat the same way (`/\host`, `\\host`).
 */
const isNetworkPath = (url: string): boolean => /^[\\/]{2}/.test(url);

/** The URL if it may be a link target, otherwise null. */
export const safeLinkUrl = (url: string): string | null => {
	const value = normalizeUrl(url);
	if (value === "") return null;
	const found = scheme(value);
	if (found === null) return isNetworkPath(value) ? null : value;
	if (!LINK_SCHEMES.has(found)) return null;
	if (found === "mailto") return value;
	return parses(value) ? value : null;
};

/** The URL if an image may load from it, otherwise null. */
export const safeImageUrl = (url: string): string | null => {
	const value = normalizeUrl(url);
	return scheme(value) === "https" && parses(value) ? value : null;
};

/**
 * react-markdown's `urlTransform`: `href` follows the link rules, `src` the
 * image rules, and any other URL attribute is dropped. Returning null removes
 * the attribute, so the element renders without it.
 */
export const urlTransform = (url: string, key: string): string | null => {
	if (key === "href") return safeLinkUrl(url);
	if (key === "src") return safeImageUrl(url);
	return null;
};

/**
 * Whether a link points away from `origin` and should open in a new tab.
 * Relative links and mailto stay put. With no origin (rendering outside a
 * browser), every absolute http(s) link counts as external.
 */
export const isExternal = (href: string, origin: string | undefined): boolean => {
	const value = normalizeUrl(href);
	const found = scheme(value);
	if (found !== "http" && found !== "https") return isNetworkPath(value);
	if (origin === undefined) return true;
	try {
		return new URL(value).origin !== origin;
	} catch {
		return true;
	}
};

/**
 * Pure: the button text that stands in for a remote image until someone
 * chooses to load it. Names the host, so the person sees where the request
 * would go before it's made.
 */
export const imageLoadLabel = (url: string, alt: string | undefined): string => {
	const host = URL.canParse(url) ? new URL(url).host : "another site";
	const name = alt?.trim() ?? "";
	return name === "" ? `Load image from ${host}` : `Load image from ${host}: ${name}`;
};
