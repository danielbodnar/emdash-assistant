/**
 * The provider's own web search tool, when the configured provider and model
 * have one. The provider runs the search with its own key and bills it there;
 * the Worker never sees the request.
 *
 * | Provider          | Tool                                   | Key             |
 * | ----------------- | -------------------------------------- | --------------- |
 * | anthropic         | webSearch_20260318 (dynamic filtering) | `web_search`    |
 * |                   | on Opus/Sonnet 4.6 and later, else     |                 |
 * |                   | webSearch_20250305; maxUses = cap      |                 |
 * | openai            | webSearch (Responses API)              | `web_search`    |
 * | google            | googleSearch, only on models that can  | `google_search` |
 * |                   | mix it with function tools             |                 |
 * | workers-ai,       | none                                   |                 |
 * | openai-compatible |                                        |                 |
 *
 * Google drops every function tool from a request when the model can't mix
 * them with provider tools, so googleSearch is offered only when the model
 * catalog says it can. Models the catalogs don't list are treated as having
 * no native search, so the search API is used instead.
 */
import { anthropic, anthropicModelCapabilities } from "@ai-sdk/anthropic";
import { google, googleModelCapabilities } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import type { Tool } from "ai";
import type { ProviderSettings, WebSearchSettings } from "../types.ts";

export type NativeSearchKind = "anthropic-dynamic" | "anthropic-basic" | "openai" | "google";

export interface NativeSearchTool {
	/** Key in the ToolSet. The provider's own tool name. */
	key: string;
	tool: Tool;
	kind: NativeSearchKind;
}

/**
 * Claude models with web_search's dynamic filtering (Opus 4.6+, Sonnet 4.6+,
 * and the 5.x Opus and Sonnet lines). Older models get the basic version.
 */
const ANTHROPIC_DYNAMIC = /^claude-(?:opus|sonnet)-(?:4-[6-9]|[5-9])(?:[-.@]|$)/;
/** Claude 3 (not 3.5 or 3.7) has no web search. */
const ANTHROPIC_NO_SEARCH = /^claude-3-(?:haiku|sonnet|opus)-/;
/** OpenAI models the Responses API web_search tool doesn't support. */
const OPENAI_NO_SEARCH =
	/^(?:gpt-3\.5|gpt-4(?:-|$)|gpt-4\.1-nano|o1-(?:mini|preview)|text-|davinci|babbage)/;

const anthropicKind = (model: string): NativeSearchKind | null => {
	const listed = anthropicModelCapabilities(model);
	const supported =
		listed === undefined
			? model.startsWith("claude-") && !ANTHROPIC_NO_SEARCH.test(model)
			: listed.endpoints.messages.capabilities.tools.webSearch !== false;
	if (!supported) return null;
	return ANTHROPIC_DYNAMIC.test(model) ? "anthropic-dynamic" : "anthropic-basic";
};

const googleKind = (model: string): NativeSearchKind | null => {
	const tools = googleModelCapabilities(model)?.endpoints.generateContent?.capabilities.tools;
	if (tools === undefined) return null;
	return tools.providerTools && tools.mixed && tools.googleSearch !== false ? "google" : null;
};

/** Pure: which built-in search tool the provider and model have, if any. */
export const nativeSearchKind = (provider: ProviderSettings): NativeSearchKind | null => {
	const model = provider.model.trim();
	switch (provider.provider) {
		case "anthropic":
			return anthropicKind(model);
		case "openai":
			return OPENAI_NO_SEARCH.test(model) ? null : "openai";
		case "google":
			return googleKind(model);
		case "workers-ai":
		case "openai-compatible":
			return null;
	}
};

/** Pure: whether the configured provider and model have a built-in search tool. */
export const nativeAvailable = (provider: ProviderSettings): boolean =>
	nativeSearchKind(provider) !== null;

/** Builds the provider's search tool, or null when there's none. */
export const nativeSearchTool = (
	provider: ProviderSettings,
	settings: Pick<WebSearchSettings, "maxCallsPerRequest">,
): NativeSearchTool | null => {
	const kind = nativeSearchKind(provider);
	switch (kind) {
		case null:
			return null;
		case "anthropic-dynamic":
			return {
				kind,
				key: "web_search",
				tool: anthropic.tools.webSearch_20260318({ maxUses: settings.maxCallsPerRequest }),
			};
		case "anthropic-basic":
			return {
				kind,
				key: "web_search",
				tool: anthropic.tools.webSearch_20250305({ maxUses: settings.maxCallsPerRequest }),
			};
		case "openai":
			return { kind, key: "web_search", tool: openai.tools.webSearch({}) };
		case "google":
			return { kind, key: "google_search", tool: google.tools.googleSearch({}) };
	}
};

/**
 * Pure: whether the provider enforces the per-message cap on its own search.
 * Only Anthropic's tool takes a limit (`maxUses`). OpenAI and Google run as
 * many searches as the model asks for in a step.
 */
export const nativeHonoursCap = (kind: NativeSearchKind): boolean =>
	kind === "anthropic-dynamic" || kind === "anthropic-basic";
