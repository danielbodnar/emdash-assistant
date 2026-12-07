/**
 * Fenced code blocks. Code shows as plain `<pre><code>` straight away; the
 * Shiki highlighter (react-shiki's web bundle) loads the first time a reply
 * contains a block in a named language, then replaces the plain block. The
 * highlighter renders React elements, never an HTML string.
 */
import type { SyntaxHighlighterProps } from "@assistant-ui/react-markdown";
import { Suspense, lazy } from "react";
import type { ReactNode } from "react";
import { shikiThemeFor, useAdminTheme } from "./admin-theme.ts";
import type { AdminTheme } from "./admin-theme.ts";
import { isPlainLanguage } from "./detect.ts";

type PlainCodeProps = Pick<SyntaxHighlighterProps, "components" | "code">;

/**
 * Unhighlighted code in the primitive's own `pre` and `code` elements, which
 * already carry the fence's `language-*` class and `data-fence` mark.
 */
export const PlainCode = ({ components: { Pre, Code }, code }: PlainCodeProps) => (
	<Pre className="eda-md__pre" tabIndex={0} aria-label="Code">
		<Code>{code}</Code>
	</Pre>
);

type HighlightedProps = {
	readonly code: string;
	readonly language: string;
	readonly theme: AdminTheme;
	readonly fallback: ReactNode;
};

// Highlighting waits this long after the last change, so a streaming block
// isn't re-highlighted on every token.
const HIGHLIGHT_DELAY_MS = 120;

const Unhighlighted = ({ fallback }: HighlightedProps) => fallback;

const Highlighted = lazy(async () => {
	// A failed chunk load leaves code plain rather than breaking the message.
	const shiki = await import("react-shiki/web").catch(() => null);
	if (!shiki) return { default: Unhighlighted };
	const { useShikiHighlighter } = shiki;
	const ShikiCode = ({ code, language, theme, fallback }: HighlightedProps) => {
		const highlighted = useShikiHighlighter(code, language, shikiThemeFor(theme), {
			engine: "javascript",
			delay: HIGHLIGHT_DELAY_MS,
		});
		return highlighted ? (
			<div className="eda-md__highlight" role="region" aria-label="Code" tabIndex={0}>
				{highlighted}
			</div>
		) : (
			fallback
		);
	};
	return { default: ShikiCode };
});

const trimFinalNewline = (code: string): string => code.replace(/\n$/, "");

export const SyntaxHighlighter = ({ components, language, code }: SyntaxHighlighterProps) => {
	const theme = useAdminTheme();
	const plain = <PlainCode components={components} code={code} />;
	if (isPlainLanguage(language)) return plain;
	return (
		<Suspense fallback={plain}>
			<Highlighted
				code={trimFinalNewline(code)}
				language={language}
				theme={theme}
				fallback={plain}
			/>
		</Suspense>
	);
};
