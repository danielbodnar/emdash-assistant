/**
 * Which of a server's tools the chat offers, and which need approval.
 *
 * Pure. Only the admin's choices count: a tool is offered when the admin
 * allowed it and the server still lists it, and it runs without approval
 * only when the admin marked it read-only. A server's own `readOnlyHint` is
 * shown in the settings and never used here.
 */
import {
	EXTENSION_LIMITS,
	type McpServerConfig,
	type McpToolInfo,
	type McpToolPolicy,
} from "../types.ts";

/** Longest tool description kept from a server's list. */
export const TOOL_DESCRIPTION_MAX = 1_000;

export interface OfferedTool {
	name: string;
	policy: McpToolPolicy;
}

/** Pure: whether a call to a tool with this policy waits for approval. */
export const needsApproval = (policy: McpToolPolicy): boolean => !policy.readOnly;

/**
 * Pure: the tools to offer, in the server's order: allowed by the admin and
 * still listed by the server, at most `mcpToolsPerServer`.
 */
export const offeredTools = (
	config: Pick<McpServerConfig, "tools">,
	listed: readonly Pick<McpToolInfo, "name">[],
): OfferedTool[] =>
	listed
		.flatMap((tool): OfferedTool[] => {
			const policy = Object.hasOwn(config.tools, tool.name) ? config.tools[tool.name] : undefined;
			return policy?.allowed ? [{ name: tool.name, policy }] : [];
		})
		.filter((tool, index, all) => all.findIndex((other) => other.name === tool.name) === index)
		.slice(0, EXTENSION_LIMITS.mcpToolsPerServer);

/** Pure: whether any allowed tool could be offered, given whether approvals work. */
export const hasOfferableTools = (
	config: Pick<McpServerConfig, "tools">,
	approvalsAvailable: boolean,
): boolean =>
	Object.values(config.tools).some(
		(policy) => policy.allowed && (approvalsAvailable || !needsApproval(policy)),
	);

/** A tool definition as `tools/list` returns it, narrowed to what the settings show. */
export interface ListedToolDefinition {
	name: string;
	description?: string | undefined;
	annotations?: { readOnlyHint?: boolean | undefined } | undefined;
}

/** Pure: a listed tool as the settings page shows it. */
export const toToolInfo = (definition: ListedToolDefinition): McpToolInfo => ({
	name: definition.name,
	description: (definition.description ?? "").slice(0, TOOL_DESCRIPTION_MAX),
	readOnlyHint: definition.annotations?.readOnlyHint === true,
});

/** Pure: whether a URL change sends requests to a different host. */
export const sameHost = (before: string, after: string): boolean => {
	try {
		return new URL(before).host === new URL(after).host;
	} catch {
		return false;
	}
};
