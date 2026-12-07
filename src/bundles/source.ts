/**
 * Bundles in the chat: no tools, only the system prompts of enabled bundles,
 * each under a line that says where it came from and capped in length.
 * Components of a disabled bundle are left out by the other sources through
 * isActive.
 */
import {
	EXTENSION_LIMITS,
	emptyContribution,
	type BundleRecord,
	type ToolSource,
} from "../types.ts";

/** Pure: one instruction per enabled bundle with a non-empty system prompt. */
export const bundleInstructions = (bundles: readonly BundleRecord[]): string[] =>
	bundles
		.filter((bundle) => bundle.enabled && bundle.systemPrompt.trim() !== "")
		.map(
			(bundle) =>
				`Instructions from bundle ${bundle.name} (installed by an admin):\n${bundle.systemPrompt
					.trim()
					.slice(0, EXTENSION_LIMITS.bundleSystemPromptChars)}`,
		);

export const bundleInstructionSource: ToolSource = async (ctx) =>
	emptyContribution("bundles", bundleInstructions(ctx.enabledBundles));
