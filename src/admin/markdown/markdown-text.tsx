/**
 * Assistant message text rendered as GitHub-flavoured markdown through
 * assistant-ui's MarkdownTextPrimitive. Code blocks get a header with a copy
 * button and lazy syntax highlighting, `mermaid` fences become diagrams once
 * closed, and math renders with KaTeX once a message contains some. Text
 * streams in smoothly unless the person prefers reduced motion.
 */
import { MarkdownTextPrimitive } from "@assistant-ui/react-markdown";
import type { MarkdownTextPrimitiveProps } from "@assistant-ui/react-markdown";
import type { TextMessagePartProps } from "@assistant-ui/react";
import { usePrefersReducedMotion } from "./admin-theme.ts";
import { SyntaxHighlighter } from "./code-block.tsx";
import { CodeHeader } from "./code-header.tsx";
import { markdownElements } from "./elements.tsx";
import { preprocessMath, useMathPlugins } from "./math.ts";
import { MermaidDiagram } from "./mermaid-diagram.tsx";
import { disallowedElements, pipelineOptions } from "./pipeline.ts";
// oxlint-disable-next-line import/no-unassigned-import -- a stylesheet, bundled by Vite
import "./markdown.css";

const components: MarkdownTextPrimitiveProps["components"] = {
	...markdownElements,
	SyntaxHighlighter,
	CodeHeader,
};

const componentsByLanguage: MarkdownTextPrimitiveProps["componentsByLanguage"] = {
	mermaid: { SyntaxHighlighter: MermaidDiagram },
};

const disallowed = [...disallowedElements];

export const MarkdownText = ({ text }: TextMessagePartProps) => {
	const math = useMathPlugins(text);
	const reducedMotion = usePrefersReducedMotion();
	return (
		<MarkdownTextPrimitive
			className="eda-md"
			smooth={!reducedMotion}
			remarkPlugins={math ? math.remarkPlugins : pipelineOptions.remarkPlugins}
			rehypePlugins={math ? math.rehypePlugins : null}
			urlTransform={pipelineOptions.urlTransform}
			disallowedElements={disallowed}
			components={components}
			componentsByLanguage={componentsByLanguage}
			{...(math ? { preprocess: preprocessMath } : {})}
		/>
	);
};
