/**
 * Element overrides for assistant markdown: links, images, headings, task-list
 * checkboxes and tables. URLs have already been through `urlTransform`, so a
 * refused link arrives here without an `href` and a refused image without a
 * `src`. The checks below repeat the policy so these components stay safe on
 * their own.
 */
import { createElement, useState, type ComponentPropsWithoutRef } from "react";
import { replyHeadingTag } from "./heading-level.ts";
import { imageLoadLabel, isExternal, safeImageUrl, safeLinkUrl } from "./link-policy.ts";

type WithNode<T extends keyof React.JSX.IntrinsicElements> = ComponentPropsWithoutRef<T> & {
	node?: unknown;
};

const currentOrigin = (): string | undefined => globalThis.location?.origin;

/** A link, opened in a new tab when it leaves the admin's origin; plain text when refused. */
export const MarkdownLink = ({ node: _node, href, children, ...rest }: WithNode<"a">) => {
	const safe = typeof href === "string" ? safeLinkUrl(href) : null;
	if (safe === null) return <span className="eda-md__unlinked">{children}</span>;
	const external = isExternal(safe, currentOrigin());
	return (
		<a
			{...rest}
			href={safe}
			{...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
		>
			{children}
		</a>
	);
};

/**
 * An image from https, shown as a button naming its host until clicked, so
 * no request leaves the browser unless the person asks for it. Alt text for
 * anything else.
 */
export const MarkdownImage = ({ node: _node, src, alt, ...rest }: WithNode<"img">) => {
	const [load, setLoad] = useState(false);
	const safe = typeof src === "string" ? safeImageUrl(src) : null;
	if (safe === null) return alt ? <span className="eda-md__img-alt">{alt}</span> : null;
	if (!load) {
		return (
			<button type="button" className="eda-md__img-load" onClick={() => setLoad(true)}>
				{imageLoadLabel(safe, alt)}
			</button>
		);
	}
	return (
		<img
			{...rest}
			src={safe}
			alt={alt ?? ""}
			loading="lazy"
			decoding="async"
			referrerPolicy="no-referrer"
		/>
	);
};

/** A task-list checkbox that shows its state and can't be toggled. Other inputs don't render. */
export const MarkdownInput = ({ node: _node, type, checked }: WithNode<"input">) => {
	if (type !== "checkbox") return null;
	const done = checked === true;
	return (
		<input
			type="checkbox"
			className="eda-md__task"
			checked={done}
			disabled
			readOnly
			aria-label={done ? "Done" : "Not done"}
		/>
	);
};

/** A table in its own focusable scroll box, so a wide table doesn't widen the page. */
export const MarkdownTable = ({ node: _node, children, ...rest }: WithNode<"table">) => (
	<div className="eda-md__table" role="region" aria-label="Table" tabIndex={0}>
		<table {...rest}>{children}</table>
	</div>
);

/** A reply heading, moved below the page's own headings (see heading-level.ts). */
const replyHeading = (level: 1 | 2 | 3 | 4 | 5 | 6) => {
	const tag = replyHeadingTag(level);
	const Heading = ({ node: _node, children, ...rest }: WithNode<"h1">) =>
		createElement(tag, { ...rest, "data-level": level }, children);
	return Heading;
};

export const markdownElements = {
	a: MarkdownLink,
	img: MarkdownImage,
	input: MarkdownInput,
	table: MarkdownTable,
	h1: replyHeading(1),
	h2: replyHeading(2),
	h3: replyHeading(3),
	h4: replyHeading(4),
	h5: replyHeading(5),
	h6: replyHeading(6),
} as const;
