/**
 * Pure: the HTML heading level for a heading in an assistant reply.
 *
 * The chat page uses h1 for its title and h2 for notices, and tool cards use
 * h3. A reply sits below them, so its headings move down two levels: `#`
 * becomes h3, `##` h4, `###` h5, and anything deeper h6. The written level
 * stays on the element as `data-level`, so the reply's own sizes don't change.
 */
export type HeadingTag = "h3" | "h4" | "h5" | "h6";

export const replyHeadingTag = (level: number): HeadingTag => {
	const shifted = Math.min(6, Math.max(3, Math.trunc(level) + 2));
	return `h${shifted}` as HeadingTag;
};
