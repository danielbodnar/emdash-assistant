/**
 * Whether a request gets the code tools: a configured repo, a token, and a
 * user with plugins:manage. The endpoint builds a GitHubPort only when this
 * is true.
 */
import type { Permission, ResolvedAssistantOptions } from "../../types.ts";

export interface CodeProposalGate {
	github: ResolvedAssistantOptions["github"];
	/** Value of the token env var, if any. */
	token: string | null | undefined;
	can(permission: Permission): boolean;
}

export const codeProposalsEnabled = ({ github, token, can }: CodeProposalGate): boolean =>
	github !== null &&
	github.owner !== "" &&
	github.name !== "" &&
	typeof token === "string" &&
	token.trim() !== "" &&
	can("plugins:manage");
