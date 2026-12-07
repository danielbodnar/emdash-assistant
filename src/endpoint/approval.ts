/**
 * Server-side tool approval. Tools in APPROVAL_REQUIRED run only after the
 * person approves the call in the chat. Approvals are HMAC-signed with a
 * Worker secret so the browser can't forge one; without that secret the
 * approval tools aren't offered at all.
 */
import type { ToolSet } from "ai";
import { APPROVAL_REQUIRED, type ToolName } from "../types.ts";

/** Shortest approval secret accepted, in characters. */
export const MIN_APPROVAL_SECRET_LENGTH = 32;

const needsApproval = (name: string): boolean => APPROVAL_REQUIRED.has(name as ToolName);

/** `toolApproval` for streamText: "user-approval" for each offered tool that needs it. */
export const approvalConfig = (tools: ToolSet): Record<string, "user-approval"> =>
	Object.fromEntries(
		Object.keys(tools)
			.filter(needsApproval)
			.map((name) => [name, "user-approval" as const]),
	);

export const withoutApprovalTools = (tools: ToolSet): ToolSet =>
	Object.fromEntries(Object.entries(tools).filter(([name]) => !needsApproval(name)));

/** The approval secret from the environment, or null when it's missing or too short. */
export const approvalSecret = (value: unknown): string | null =>
	typeof value === "string" && value.length >= MIN_APPROVAL_SECRET_LENGTH ? value : null;
