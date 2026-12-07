/**
 * Settings and auth → AI SDK language model. No I/O: the model calls out only
 * when the endpoint streams.
 *
 * | Provider          | Auth           | Route                                                        |
 * | ----------------- | -------------- | ------------------------------------------------------------ |
 * | workers-ai        | (binding)      | createAI({ binding, id: gateway? })(modelId)                 |
 * | anthropic/openai/ | gateway-byok   | vendor model with a placeholder key, through createAI with   |
 * | google            |                | byokAlias; createAI strips the vendor auth header and the    |
 * |                   |                | gateway adds the stored key                                  |
 * |                   | api-key        | vendor model directly, or through createAI with              |
 * |                   |                | vendorKey: "request" when a gateway is set                   |
 * | openai-compatible | api-key / none | createOpenAICompatible({ baseURL, apiKey? }); never gateway  |
 *
 * Without a gateway id, createAI uses the account's "default" gateway for
 * Workers AI. `settings.baseURL` applies to openai-compatible only.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { createAI, type CloudflareLanguageModelId } from "agents/models/ai-sdk";
import type { LanguageModel } from "ai";
import { portError, type ProviderAuth, type ProviderSettings } from "../types.ts";

export interface ModelEnv {
	/** The Workers AI binding, when the Worker has one. */
	ai?: Ai;
	/** Fetch for direct vendor calls; tests inject one. */
	fetch?: typeof fetch;
}

/** Stands in for the vendor key when AI Gateway supplies it. Never sent: createAI strips it. */
export const PLACEHOLDER_KEY = "byok-held-by-ai-gateway";

type VendorProvider = "anthropic" | "openai" | "google";

const vendorModel = (
	provider: VendorProvider,
	model: string,
	apiKey: string,
	customFetch: typeof fetch | undefined,
): LanguageModelV4 => {
	const common = { apiKey, ...(customFetch === undefined ? {} : { fetch: customFetch }) };
	switch (provider) {
		case "anthropic":
			return createAnthropic(common)(model);
		case "openai":
			return createOpenAI(common)(model);
		case "google":
			return createGoogle(common)(model);
	}
};

const requireBinding = (env: ModelEnv, why: string): Ai => {
	if (env.ai === undefined) throw portError("unavailable", `${why} needs the Workers AI binding.`);
	return env.ai;
};

const gatewayFor = (binding: Ai, gateway: string | undefined) =>
	createAI(gateway === undefined ? { binding } : { binding, id: gateway });

const noKey = (provider: string) =>
	portError("unavailable", `No key is set for ${provider}. Save one in the assistant settings.`);

export const resolveModel = (
	settings: ProviderSettings,
	auth: ProviderAuth,
	env: ModelEnv,
): LanguageModel => {
	const { provider, model, gateway } = settings;

	if (provider === "workers-ai") {
		const binding = requireBinding(env, "Workers AI");
		return gatewayFor(binding, gateway)(model as CloudflareLanguageModelId);
	}

	if (provider === "openai-compatible") {
		if (settings.baseURL === undefined) {
			throw portError("invalid", "An OpenAI-compatible provider needs a base URL.");
		}
		return createOpenAICompatible({
			name: "openai-compatible",
			baseURL: settings.baseURL,
			...(auth.kind === "api-key" ? { apiKey: auth.apiKey } : {}),
			...(env.fetch === undefined ? {} : { fetch: env.fetch }),
		}).chatModel(model);
	}

	switch (auth.kind) {
		case "gateway-byok": {
			const binding = requireBinding(env, "A key held by AI Gateway");
			return gatewayFor(binding, auth.gateway)(
				vendorModel(provider, model, PLACEHOLDER_KEY, undefined),
				{ byokAlias: auth.alias, vendorKey: "gateway" },
			);
		}
		case "api-key": {
			if (gateway === undefined) return vendorModel(provider, model, auth.apiKey, env.fetch);
			const binding = requireBinding(env, "Routing through AI Gateway");
			return gatewayFor(binding, gateway)(vendorModel(provider, model, auth.apiKey, undefined), {
				vendorKey: "request",
			});
		}
		case "binding":
		case "none":
			throw noKey(provider);
	}
};
