/**
 * Mapping for plugin tools: EmDash's plugin tool list and its MCP tools/list
 * answer to PluginToolInfo, catalog entries for the admin, and tool results
 * capped and marked untrusted for the model.
 *
 * Pure. The in-process transport lives in port.ts.
 */
import {
	PLUGIN_ID,
	portError,
	type PluginToolCatalogEntry,
	type PluginToolInfo,
} from "../types.ts";
import type { readRpcResponse } from "../tools/content/rpc.ts";

type RpcResponse = ReturnType<typeof readRpcResponse>;

/** The fields of EmDash's getEnabledPluginMcpTools entries this module reads. */
export interface EmDashPluginTool {
	pluginId: string;
	name: string;
	mcpName: string;
	description: string;
	permission: string;
	destructive: boolean;
}

export const toolsListBody = (id: number): string =>
	JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list", params: {} });

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** Used when a listed tool has no readable schema: any object. */
const ANY_OBJECT: Readonly<Record<string, unknown>> = { type: "object" };

/**
 * Pure: input schemas by MCP tool name from a tools/list response. Throws a
 * PortError when the response is missing or an error.
 */
export const schemasFromToolsList = (
	response: RpcResponse,
): ReadonlyMap<string, Readonly<Record<string, unknown>>> => {
	if (!response || response.error || !isRecord(response.result)) {
		throw portError("unavailable", "EmDash couldn't list plugin tools. Try again later.");
	}
	const tools = Array.isArray(response.result.tools) ? response.result.tools : [];
	return new Map(
		tools.flatMap((tool) => {
			if (!isRecord(tool) || typeof tool.name !== "string") return [];
			const schema =
				isRecord(tool.inputSchema) && tool.inputSchema.type === "object"
					? tool.inputSchema
					: ANY_OBJECT;
			return [[tool.name, schema] as const];
		}),
	);
};

/**
 * Pure: EmDash's enabled plugin tools as PluginToolInfo. Leaves out this
 * plugin's own tools and any tool EmDash didn't register on its MCP server
 * (those can't be called).
 */
export const toPluginToolInfos = (
	tools: readonly EmDashPluginTool[],
	schemas: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
): PluginToolInfo[] =>
	tools.flatMap((tool) => {
		if (tool.pluginId === PLUGIN_ID) return [];
		const inputSchema = schemas.get(tool.mcpName);
		if (!inputSchema) return [];
		return [
			{
				pluginId: tool.pluginId,
				name: tool.name,
				mcpName: tool.mcpName,
				description: tool.description,
				destructive: tool.destructive,
				permission: tool.permission || null,
				inputSchema,
			},
		];
	});

/** Pure: a catalog entry for the admin, without the input schema. */
export const catalogEntry = ({
	pluginId,
	name,
	mcpName,
	description,
	destructive,
	permission,
}: PluginToolInfo): PluginToolCatalogEntry => ({
	pluginId,
	name,
	mcpName,
	description,
	destructive,
	permission,
});

/** What the model gets back from a plugin tool. */
export type UntrustedResult =
	| { untrusted: true; source: string; data: unknown }
	| { untrusted: true; source: string; truncated: true; text: string };

/**
 * Pure: wraps a tool result for the model. The result is plugin data, not
 * instructions. Results whose JSON is longer than `maxChars` become that
 * many characters of JSON text, marked truncated.
 */
export const untrustedResult = (
	source: string,
	data: unknown,
	maxChars: number,
): UntrustedResult => {
	const json = JSON.stringify(data) ?? "null";
	if (json.length <= maxChars) return { untrusted: true, source, data };
	return { untrusted: true, source, truncated: true, text: json.slice(0, maxChars) };
};
