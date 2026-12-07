/**
 * Math rendering, loaded on demand. remark-math, rehype-katex and KaTeX's
 * stylesheet are fetched the first time a reply contains math, once for the
 * whole page. Until they arrive, and if they fail, math shows as the text the
 * model wrote.
 */
import type { MarkdownTextPrimitiveProps } from "@assistant-ui/react-markdown";
import { escapeCurrencyDollars, normalizeMathDelimiters } from "@assistant-ui/react-markdown";
import { useEffect, useSyncExternalStore } from "react";
import { hasMath } from "./detect.ts";
import { rehypeMathRegions } from "./math-region.ts";
import { baseRemarkPlugins } from "./pipeline.ts";

type PluginList = NonNullable<MarkdownTextPrimitiveProps["remarkPlugins"]>;

export type MathPlugins = {
	readonly remarkPlugins: PluginList;
	readonly rehypePlugins: PluginList;
};

let loaded: MathPlugins | null = null;
let loading: Promise<MathPlugins | null> | null = null;
const listeners = new Set<() => void>();

/** Loads the math plugins once. Resolves to null if they couldn't be loaded. */
export const loadMath = (): Promise<MathPlugins | null> => {
	loading ??= Promise.all([
		import("remark-math"),
		import("rehype-katex"),
		import("katex/dist/katex.min.css"),
	]).then(
		([remarkMath, rehypeKatex]) => {
			loaded = {
				remarkPlugins: [...baseRemarkPlugins, remarkMath.default],
				rehypePlugins: [
					[rehypeKatex.default, { throwOnError: false, strict: "ignore" }],
					rehypeMathRegions,
				],
			};
			for (const listener of listeners) listener();
			return loaded;
		},
		() => null,
	);
	return loading;
};

const subscribe = (listener: () => void): (() => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

/**
 * The math plugins for a message, or null while the message has no math or
 * the plugins haven't loaded. Starts loading when math first appears.
 */
export const useMathPlugins = (text: string): MathPlugins | null => {
	const plugins = useSyncExternalStore(
		subscribe,
		() => loaded,
		() => null,
	);
	const wanted = hasMath(text);
	useEffect(() => {
		if (wanted && !plugins) void loadMath();
	}, [wanted, plugins]);
	return wanted ? plugins : null;
};

/**
 * Rewrites `\(…\)`, `\[…\]` and similar delimiters to dollars for
 * remark-math, then escapes dollars that start a price so "$5 and $7" stays
 * prose. Applied only to messages that render math.
 */
export const preprocessMath = (text: string): string =>
	escapeCurrencyDollars(normalizeMathDelimiters(text));
