/**
 * Fenced `mermaid` blocks drawn as diagrams. The source shows as code until
 * the closing fence arrives; then mermaid loads (once per page) with the
 * settings in mermaid-config.ts and draws the diagram in the admin's light or
 * dark theme, redrawing when the theme changes. The SVG is scrubbed
 * (svg-scrub.ts) before it's inserted. A diagram that can't be drawn shows
 * its source with a short note.
 */
import type { SyntaxHighlighterProps } from "@assistant-ui/react-markdown";
import { useEffect, useId, useState } from "react";
import { useAdminTheme } from "./admin-theme.ts";
import type { AdminTheme } from "./admin-theme.ts";
import { PlainCode } from "./code-block.tsx";
import { fenceStateOf } from "./fence-status.ts";
import { mermaidConfig } from "./mermaid-config.ts";
import { scrubSvg } from "./svg-scrub.ts";

import type { Mermaid } from "mermaid";

let mermaidModule: Promise<Mermaid> | null = null;
const loadMermaid = (): Promise<Mermaid> => {
	mermaidModule ??= import("mermaid").then((module) => module.default);
	return mermaidModule;
};

let renderCount = 0;

const drawDiagram = async (baseId: string, code: string, theme: AdminTheme): Promise<string> => {
	const mermaid = await loadMermaid();
	mermaid.initialize(mermaidConfig(theme));
	renderCount += 1;
	const { svg } = await mermaid.render(`${baseId}-${renderCount}`, code);
	const scrubbed = scrubSvg(svg);
	if (scrubbed === null) throw new Error("diagram output isn't SVG");
	return scrubbed;
};

type DrawState =
	| { readonly kind: "drawing" }
	| { readonly kind: "drawn"; readonly svg: string }
	| { readonly kind: "failed" };

const elementId = (reactId: string): string =>
	`eda-mermaid-${reactId.replace(/[^A-Za-z0-9_-]/g, "")}`;

const DrawnDiagram = (props: SyntaxHighlighterProps) => {
	const theme = useAdminTheme();
	const baseId = elementId(useId());
	const [state, setState] = useState<DrawState>({ kind: "drawing" });

	useEffect(() => {
		let live = true;
		drawDiagram(baseId, props.code, theme).then(
			(svg) => live && setState({ kind: "drawn", svg }),
			() => live && setState({ kind: "failed" }),
		);
		return () => {
			live = false;
		};
	}, [baseId, props.code, theme]);

	if (state.kind === "drawn") {
		return (
			<figure className="eda-md__diagram">
				{/* The one place assistant output is inserted as markup: an SVG that
				    mermaid drew in strict mode with SVG labels, then scrubbed of
				    anything that loads, links or runs. Focusable so a wide diagram
				    can be scrolled from the keyboard. */}
				<div
					className="eda-md__diagram-svg"
					role="region"
					aria-label="Diagram"
					tabIndex={0}
					dangerouslySetInnerHTML={{ __html: state.svg }}
				/>
			</figure>
		);
	}
	return (
		<>
			<PlainCode components={props.components} code={props.code} />
			{state.kind === "failed" && (
				<p className="eda-md__diagram-error" role="note">
					This diagram couldn't be drawn.
				</p>
			)}
		</>
	);
};

export const MermaidDiagram = (props: SyntaxHighlighterProps) =>
	fenceStateOf(props.node) === "open" ? (
		<PlainCode components={props.components} code={props.code} />
	) : (
		<DrawnDiagram {...props} />
	);
