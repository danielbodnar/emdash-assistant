/**
 * The last pass over a diagram's SVG before it's put in the page.
 *
 * Mermaid's strict mode sanitises label text, but not the finished SVG, and
 * diagram source can set styles (`style A fill:url(...)`, `classDef`). This
 * pass removes anything that would make the browser fetch or navigate when the
 * SVG is inserted: elements that load or link, attributes naming another
 * resource, and CSS `url()` and `@import` that point outside the SVG.
 * References inside the SVG (`#arrowhead`, `url(#gradient)`) stay.
 */

/** Elements removed with everything inside them. */
export const SCRUBBED_TAGS = [
	"a",
	"audio",
	"embed",
	"foreignObject",
	"iframe",
	"image",
	"img",
	"object",
	"script",
	"video",
] as const;

/** Attributes that name another resource. Removed unless they point inside the SVG. */
export const REFERENCE_ATTRIBUTES = ["href", "xlink:href", "src", "srcset", "action"] as const;

/** Pure: whether an attribute value points inside the SVG. */
export const isInternalReference = (value: string): boolean => value.trim().startsWith("#");

const CSS_URL = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
const CSS_IMPORT = /@import[^;]*;?/gi;

/** Pure: CSS with every outside `url()` replaced by `none` and every `@import` removed. */
export const scrubCss = (css: string): string =>
	css
		.replace(CSS_IMPORT, "")
		.replace(CSS_URL, (whole, _quote: string, target: string) =>
			isInternalReference(target) ? whole : "none",
		);

// Live collections change as nodes go, so each loop below walks a copy.
const scrubElement = (element: Element): void => {
	for (const name of REFERENCE_ATTRIBUTES) {
		const value = element.getAttribute(name);
		if (value !== null && !isInternalReference(value)) element.removeAttribute(name);
	}
	for (const attribute of Array.from(element.attributes)) {
		if (attribute.name.toLowerCase().startsWith("on")) element.removeAttribute(attribute.name);
	}
	const style = element.getAttribute("style");
	if (style !== null) element.setAttribute("style", scrubCss(style));
};

/**
 * The SVG markup with nothing that reaches outside it, or null when it
 * doesn't parse as SVG. Needs a DOM (`DOMParser`), so it runs in the browser.
 */
export const scrubSvg = (svg: string): string | null => {
	const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
	const root = doc.documentElement;
	if (root.nodeName.toLowerCase() !== "svg" || doc.querySelector("parsererror") !== null) {
		return null;
	}
	for (const tag of SCRUBBED_TAGS) {
		for (const found of Array.from(root.getElementsByTagName(tag))) found.remove();
	}
	for (const style of Array.from(root.getElementsByTagName("style"))) {
		style.textContent = scrubCss(style.textContent ?? "");
	}
	scrubElement(root);
	for (const element of Array.from(root.getElementsByTagName("*"))) scrubElement(element);
	return new XMLSerializer().serializeToString(root);
};
