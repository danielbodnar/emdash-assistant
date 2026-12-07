/**
 * A remark plugin that marks each code block with whether its closing fence
 * has arrived. The mark lands on the rendered `<code>` element as
 * `data-fence="closed"` or `data-fence="open"`, so a renderer that needs the
 * whole block (a diagram) can wait while the reply is still streaming.
 */
import { fenceIsClosed } from "./detect.ts";

type Point = { readonly offset?: number | undefined };
type TreeNode = {
	type: string;
	children?: TreeNode[];
	position?: { readonly start: Point; readonly end: Point } | undefined;
	data?: { hProperties?: Record<string, unknown> } & Record<string, unknown>;
};

/** The hast property the mark is stored under; it renders as `data-fence`. */
export const FENCE_PROPERTY = "dataFence";

export type FenceState = "closed" | "open";

const walk = (node: TreeNode, visit: (node: TreeNode) => void): void => {
	visit(node);
	for (const child of node.children ?? []) walk(child, visit);
};

const fenceState = (node: TreeNode, source: string): FenceState => {
	const start = node.position?.start.offset;
	const end = node.position?.end.offset;
	if (start === undefined || end === undefined) return "closed";
	return fenceIsClosed(source.slice(start, end)) ? "closed" : "open";
};

/** Adds the fence mark to every `code` node in an mdast tree. */
export const markFences = (tree: TreeNode, source: string): void =>
	walk(tree, (node) => {
		if (node.type !== "code") return;
		const data = node.data ?? {};
		node.data = {
			...data,
			hProperties: { ...data.hProperties, [FENCE_PROPERTY]: fenceState(node, source) },
		};
	});

/** The remark plugin. */
export const remarkFenceStatus =
	() =>
	(tree: TreeNode, file: { readonly value: unknown }): void =>
		markFences(tree, String(file.value ?? ""));

/** The fence mark on a rendered `code` element, or "closed" when it has none. */
export const fenceStateOf = (
	node: { readonly properties?: Readonly<Record<string, unknown>> } | undefined,
): FenceState => (node?.properties?.[FENCE_PROPERTY] === "open" ? "open" : "closed");
