/**
 * Extension tools for one chat request: run every tool source (MCP servers,
 * skills, plugin tools, web search, bundle instructions) within a shared
 * time budget, merge what they contribute with the built-in tools, and close
 * what they opened when the response ends.
 *
 * - A source that throws or misses the budget contributes nothing, and the
 *   model gets one line saying so. A late contribution is closed as soon as
 *   it arrives, so its MCP clients don't leak.
 * - Built-in tool names win any clash. Between extension sources, the first
 *   source in order wins. At most EXTENSION_LIMITS.extensionToolsMax
 *   extension tools are offered.
 * - Without the approval secret, a tool a source marked for approval is
 *   dropped here too, whatever the source did.
 */
import type { ToolSet } from "ai";
import {
	EXTENSION_LIMITS,
	TOOL_NAMES,
	emptyContribution,
	type ConfigStore,
	type ExtensionContext,
	type ExtensionLogger,
	type PluginToolsPort,
	type SecretPort,
	type ToolContribution,
	type ToolSource,
	type ToolSourceId,
} from "../types.ts";

export interface NamedToolSource {
	id: ToolSourceId;
	source: ToolSource;
}

/** The request-scoped ports the endpoint can't build without EmDash. */
export interface ExtensionBase {
	config: ConfigStore;
	secrets: SecretPort;
	pluginTools: PluginToolsPort | null;
	fetch: typeof fetch;
}

const SOURCE_LABEL: Readonly<Record<ToolSourceId, string>> = {
	mcp: "MCP server",
	skills: "skill",
	plugins: "plugin",
	web: "web search",
	bundles: "bundle",
};

/** Pure: the prompt line for a source that failed or ran out of time. */
export const sourceUnavailableLine = (id: ToolSourceId): string =>
	`The ${SOURCE_LABEL[id]} tools aren't available for this reply. Don't claim to have used them.`;

const TIMEOUT = Symbol("timeout");

/**
 * Runs every source with one deadline. Always resolves, with one
 * contribution per source in the order given.
 */
export const gatherContributions = async (
	sources: readonly NamedToolSource[],
	ctx: ExtensionContext,
	budgetMs: number,
): Promise<ToolContribution[]> => {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<typeof TIMEOUT>((resolve) => {
		timer = setTimeout(() => resolve(TIMEOUT), budgetMs);
	});
	try {
		return await Promise.all(
			sources.map(async ({ id, source }) => {
				const running = source(ctx).catch((error: unknown) => {
					ctx.log.warn("extension.source-failed", {
						source: id,
						error: error instanceof Error ? error.name : "unknown",
					});
					return null;
				});
				const result = await Promise.race([running, deadline]);
				if (result === TIMEOUT) {
					ctx.log.warn("extension.source-timeout", { source: id });
					// Close whatever the source opens once it finally answers.
					void running.then((late) => late?.close()).catch(() => undefined);
					return emptyContribution(id, [sourceUnavailableLine(id)]);
				}
				return result ?? emptyContribution(id, [sourceUnavailableLine(id)]);
			}),
		);
	} finally {
		clearTimeout(timer);
	}
};

export interface MergedTools {
	tools: ToolSet;
	/** Extension tool names that need approval in the chat. */
	approval: ReadonlySet<string>;
	instructions: readonly string[];
	/** Names left out: clashes, approval tools without the secret, over the cap. */
	dropped: readonly string[];
}

const BUILT_IN: ReadonlySet<string> = new Set(TOOL_NAMES);

/** Pure: built-in tools plus each contribution's tools, by the rules above. */
export const mergeContributions = (
	builtIn: ToolSet,
	contributions: readonly ToolContribution[],
	opts: { approvalsAvailable: boolean; max?: number },
): MergedTools => {
	const max = opts.max ?? EXTENSION_LIMITS.extensionToolsMax;
	const tools: ToolSet = { ...builtIn };
	const approval = new Set<string>();
	const dropped: string[] = [];
	let added = 0;
	for (const contribution of contributions) {
		for (const [name, tool] of Object.entries(contribution.tools)) {
			const needsApproval = contribution.approval.has(name);
			const clash = BUILT_IN.has(name) || Object.hasOwn(tools, name);
			if (clash || (needsApproval && !opts.approvalsAvailable) || added >= max) {
				dropped.push(name);
				continue;
			}
			tools[name] = tool;
			added += 1;
			if (needsApproval) approval.add(name);
		}
	}
	return {
		tools,
		approval,
		instructions: contributions.flatMap((c) => c.instructions),
		dropped,
	};
};

/** Closes every contribution once, however many times it's called. Never throws. */
export const closerFor = (
	contributions: readonly ToolContribution[],
	log: ExtensionLogger,
	onClose: () => void = () => undefined,
): (() => Promise<void>) => {
	let closing: Promise<void> | null = null;
	return () => {
		// Contributions close first, so an MCP session's DELETE can still go out,
		// and only then does `onClose` abort the request's lifetime signal.
		closing ??= (async () => {
			const results = await Promise.allSettled(contributions.map((c) => c.close()));
			results.forEach((result, i) => {
				if (result.status === "rejected") {
					log.warn("extension.close-failed", { source: contributions[i]?.source ?? null });
				}
			});
			onClose();
		})();
		return closing;
	};
};

/**
 * A stream that ends like `stream` and calls `done` once when it finishes,
 * fails or is cancelled by the client.
 */
export const withStreamEnd = <T>(
	stream: ReadableStream<T>,
	done: () => void,
): ReadableStream<T> => {
	const reader = stream.getReader();
	let called = false;
	const finish = () => {
		if (called) return;
		called = true;
		done();
	};
	return new ReadableStream<T>({
		async pull(controller) {
			try {
				const next = await reader.read();
				if (next.done) {
					controller.close();
					finish();
					return;
				}
				controller.enqueue(next.value);
			} catch (error) {
				controller.error(error);
				finish();
			}
		},
		async cancel(reason) {
			try {
				await reader.cancel(reason);
			} finally {
				finish();
			}
		},
	});
};
