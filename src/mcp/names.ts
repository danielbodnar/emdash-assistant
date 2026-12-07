/**
 * Tool names for MCP servers' tools in the chat: `mcp__<server>__<tool>`.
 *
 * Pure. Providers accept `[A-Za-z0-9_-]` and at most 64 characters (OpenAI's
 * limit), so other characters become `_` and a long name is cut, keeping an
 * 8-character hash of the full name so two long names stay apart. Names that
 * still collide are dropped by `dedupe`, never merged.
 */
import { EXTENSION_LIMITS, MCP_TOOL_PREFIX } from "../types.ts";

const UNSAFE = /[^A-Za-z0-9_-]/g;
const HASH_LENGTH = 8;

/** Pure: characters outside `[A-Za-z0-9_-]` become `_`. */
export const sanitizeToolPart = (value: string): string => value.replace(UNSAFE, "_");

/** Pure: FNV-1a over the UTF-16 code units, as 8 hex digits. */
export const shortHash = (value: string): string => {
	let hash = 0x811c9dc5;
	for (let index = 0; index < value.length; index += 1) {
		hash ^= value.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(16).padStart(HASH_LENGTH, "0");
};

/**
 * Pure: fits a sanitised name into `max` characters. A name that's too long
 * keeps its start and ends with `_<hash>`, where the hash covers `original`.
 */
export const fitToolName = (
	name: string,
	original: string,
	max: number = EXTENSION_LIMITS.toolNameMax,
): string => {
	if (name.length <= max) return name;
	const head = name.slice(0, max - HASH_LENGTH - 1);
	return `${head}_${shortHash(original)}`;
};

/** Pure: the chat name of `toolName` on server `serverName`. */
export const mcpToolName = (serverName: string, toolName: string): string =>
	fitToolName(
		`${MCP_TOOL_PREFIX}${sanitizeToolPart(serverName)}__${sanitizeToolPart(toolName)}`,
		`${MCP_TOOL_PREFIX}${serverName}__${toolName}`,
	);

/** Pure: the names that occur exactly once, in their first order. Collisions are dropped. */
export const dedupe = (names: readonly string[]): string[] => {
	const counts = new Map<string, number>();
	for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
	return names.filter((name) => counts.get(name) === 1);
};
