/**
 * PluginToolInfo builders and an in-memory PluginToolsPort, for tests.
 */
import type { PluginToolInfo, PluginToolsPort } from "../types.ts";

export const pluginToolFixture = (overrides: Partial<PluginToolInfo> = {}): PluginToolInfo => {
	const pluginId = overrides.pluginId ?? "forms";
	const name = overrides.name ?? "list_submissions";
	return {
		pluginId,
		name,
		mcpName: `${pluginId}__${name}`,
		description: "List form submissions.",
		destructive: false,
		permission: "plugins:read",
		inputSchema: { type: "object", properties: { form: { type: "string" } } },
		...overrides,
	};
};

export interface FakeCall {
	mcpName: string;
	args: Record<string, unknown>;
}

/** A port that lists `tools` and answers calls with `answer`. */
export const fakePluginToolsPort = (
	tools: readonly PluginToolInfo[],
	answer: (call: FakeCall, signal?: AbortSignal) => Promise<unknown> = async () => ({ ok: true }),
): PluginToolsPort & { calls: FakeCall[] } => {
	const calls: FakeCall[] = [];
	return {
		calls,
		list: async () => tools,
		call: async (mcpName, args, signal) => {
			const call = { mcpName, args };
			calls.push(call);
			return answer(call, signal);
		},
	};
};
