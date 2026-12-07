/**
 * Server-side tool approval. Built-in tools in APPROVAL_REQUIRED, and the
 * extension tools a source marks (MCP tools not marked read-only, plugin
 * tools with approval on), run only after the person approves the call in
 * the chat. Approvals are HMAC-signed with a Worker secret so the browser
 * can't forge one; without that secret the approval tools aren't offered at
 * all.
 */
import type { ToolSet } from "ai";
import { APPROVAL_REQUIRED, type ToolName } from "../types.ts";

/** Shortest approval secret accepted, in characters. */
export const MIN_APPROVAL_SECRET_LENGTH = 32;

const builtInNeedsApproval = (name: string): boolean => APPROVAL_REQUIRED.has(name as ToolName);

/**
 * `toolApproval` for streamText: "user-approval" for each offered tool that
 * needs it, built-in or named in `extra`.
 */
export const approvalConfig = (
	tools: ToolSet,
	extra: ReadonlySet<string> = new Set(),
): Record<string, "user-approval"> =>
	Object.fromEntries(
		Object.keys(tools)
			.filter((name) => builtInNeedsApproval(name) || extra.has(name))
			.map((name) => [name, "user-approval" as const]),
	);

/** The built-in tools without the ones that need approval. */
export const withoutApprovalTools = (tools: ToolSet): ToolSet =>
	Object.fromEntries(Object.entries(tools).filter(([name]) => !builtInNeedsApproval(name)));

/** The approval secret from the environment, or null when it's missing or too short. */
export const approvalSecret = (value: unknown): string | null =>
	typeof value === "string" && value.length >= MIN_APPROVAL_SECRET_LENGTH ? value : null;
