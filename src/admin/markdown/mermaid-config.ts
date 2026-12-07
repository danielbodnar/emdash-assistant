/**
 * Pure: the mermaid settings every assistant diagram is drawn with.
 *
 * Strict security mode turns off scripts and click handlers. Labels are SVG
 * text, not HTML: with HTML labels mermaid puts a `foreignObject` in the SVG,
 * and HTML inside it could carry images or links that load or navigate when
 * the diagram renders. `dompurifyConfig` is what mermaid sanitises label text
 * with, and replaces its default, so it keeps the default's `style` ban and
 * adds every element that loads or links. The finished SVG gets one more pass
 * in svg-scrub.ts.
 */
import type { MermaidConfig } from "mermaid";
import { mermaidThemeFor, type AdminTheme } from "./admin-theme.ts";

/** Elements label text never keeps. */
export const MERMAID_FORBIDDEN_TAGS = ["style", "img", "image", "a", "foreignObject"] as const;

/** Attributes label text never keeps: anything that names another resource. */
export const MERMAID_FORBIDDEN_ATTRIBUTES = ["href", "xlink:href", "src", "srcset"] as const;

export const mermaidConfig = (theme: AdminTheme): MermaidConfig => ({
	startOnLoad: false,
	securityLevel: "strict",
	theme: mermaidThemeFor(theme),
	suppressErrorRendering: true,
	htmlLabels: false,
	flowchart: { htmlLabels: false },
	dompurifyConfig: {
		FORBID_TAGS: [...MERMAID_FORBIDDEN_TAGS],
		FORBID_ATTR: [...MERMAID_FORBIDDEN_ATTRIBUTES],
	},
});
