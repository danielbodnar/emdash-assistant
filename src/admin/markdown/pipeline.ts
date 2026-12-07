/**
 * The markdown pipeline every assistant reply goes through: GitHub-flavoured
 * markdown, the fence mark, the URL policy and the element overrides.
 *
 * There is no rehype-raw anywhere. react-markdown turns raw HTML in the text
 * into plain text, so tags in a reply show as text and never reach the DOM.
 * The disallowed list below is a second line, in case a later plugin ever
 * produces one of those elements.
 */
import type { MarkdownTextPrimitiveProps } from "@assistant-ui/react-markdown";
import remarkGfm from "remark-gfm";
import { markdownElements } from "./elements.tsx";
import { remarkFenceStatus } from "./fence-status.ts";
import { urlTransform } from "./link-policy.ts";

type PluginList = NonNullable<MarkdownTextPrimitiveProps["remarkPlugins"]>;

export const baseRemarkPlugins: PluginList = [remarkGfm, remarkFenceStatus];

export const disallowedElements: readonly string[] = [
	"script",
	"style",
	"iframe",
	"frame",
	"frameset",
	"object",
	"embed",
	"form",
	"link",
	"meta",
	"base",
];

/** Options shared by the chat renderer and the tests. */
export const pipelineOptions = {
	remarkPlugins: baseRemarkPlugins,
	urlTransform,
	disallowedElements,
	components: markdownElements,
} as const;
