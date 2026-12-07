/**
 * The bar above a code block: its language and a copy button. The result of
 * copying shows beside the button and is announced by a polite live region.
 */
import type { CodeHeaderProps } from "@assistant-ui/react-markdown";
import { useEffect, useState } from "react";
import { languageLabel } from "./detect.ts";

type CopyState = "idle" | "copied" | "failed";

const MESSAGES: Record<CopyState, string> = {
	idle: "",
	copied: "Copied",
	failed: "Couldn't copy",
};

const RESET_MS = 2500;

const writeClipboard = (text: string): Promise<void> => {
	const clipboard = globalThis.navigator?.clipboard;
	return clipboard ? clipboard.writeText(text) : Promise.reject(new Error("no clipboard"));
};

export const CodeHeader = ({ language, code }: CodeHeaderProps) => {
	const [state, setState] = useState<CopyState>("idle");
	useEffect(() => {
		if (state === "idle") return;
		const timer = setTimeout(() => setState("idle"), RESET_MS);
		return () => clearTimeout(timer);
	}, [state]);

	const label = languageLabel(language);
	const copy = () => {
		writeClipboard(code).then(
			() => setState("copied"),
			() => setState("failed"),
		);
	};

	return (
		<div className="eda-md__code-head">
			<span className="eda-md__lang">{label}</span>
			<span className="eda-md__copy-status" role="status" data-state={state}>
				{MESSAGES[state]}
			</span>
			<button
				type="button"
				className="eda-md__copy"
				onClick={copy}
				aria-label={`Copy ${label} code`}
			>
				Copy
			</button>
		</div>
	);
};
