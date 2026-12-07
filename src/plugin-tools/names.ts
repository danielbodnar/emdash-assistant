/**
 * Chat tool names for other plugins' MCP tools: `plugin__<EmDash MCP name>`.
 *
 * Pure. Characters outside [A-Za-z0-9_-] become `_`. A name longer than the
 * provider limit is cut and ends in `_` plus an 8-character hash of the full
 * MCP name, so two long names that share a prefix still differ.
 */
import { EXTENSION_LIMITS, PLUGIN_TOOL_PREFIX } from "../types.ts";

const UNSAFE = /[^A-Za-z0-9_-]/g;
const HASH_LENGTH = 8;

/** FNV-1a, 32-bit, as 8 hex characters. Stable across runs and runtimes. */
export const shortHash = (value: string): string => {
	let hash = 0x811c9dc5;
	for (let index = 0; index < value.length; index++) {
		hash ^= value.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16).padStart(HASH_LENGTH, "0");
};

/** Pure: the chat tool name for an EmDash plugin MCP tool name. */
export const pluginToolKey = (mcpName: string): string => {
	const max = EXTENSION_LIMITS.toolNameMax;
	const full = `${PLUGIN_TOOL_PREFIX}${mcpName.replace(UNSAFE, "_")}`;
	if (full.length <= max) return full;
	return `${full.slice(0, max - HASH_LENGTH - 1)}_${shortHash(mcpName)}`;
};
