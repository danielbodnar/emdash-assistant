/**
 * A rehype plugin that runs after rehype-katex. Display math scrolls sideways
 * when it is wider than the reply, so each `.katex-display` box becomes a
 * named region that a keyboard can focus and scroll.
 */

interface HastNode {
	type: string;
	tagName?: string;
	properties?: Record<string, unknown>;
	children?: HastNode[];
}

const classes = (node: HastNode): readonly unknown[] => {
	const value = node.properties?.["className"];
	return Array.isArray(value) ? value : [];
};

/** Pure: marks every display-math box in the tree as a focusable region. */
export const markMathRegions = (tree: HastNode): void => {
	if (tree.type === "element" && classes(tree).includes("katex-display")) {
		tree.properties = {
			...tree.properties,
			tabIndex: 0,
			role: "region",
			ariaLabel: "Math",
		};
	}
	for (const child of tree.children ?? []) markMathRegions(child);
};

/** The plugin: rehype calls it once and runs the returned transform on each tree. */
export const rehypeMathRegions = () => markMathRegions;
