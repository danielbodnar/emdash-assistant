/**
 * Key store on AI Gateway (BYOK). Keys are written with the Cloudflare API to
 * the gateway's provider_configs, which keeps them in Secrets Store under the
 * `ai_gateway` scope. The Worker never reads them back: at request time the
 * model names the key by alias (see providers/model.ts).
 *
 * - put: PUT .../provider_configs/{id} when the alias exists (rotate), else
 *   POST .../provider_configs { provider_slug, alias, default_config, secret }.
 * - status: GET .../provider_configs, matched on provider_slug and alias.
 *   `secret_preview` and `secret_id` are never passed on.
 * - resolve: { kind: "gateway-byok", gateway, alias }, with no network call.
 *
 * The token needs AI Gateway Edit and Secrets Store Edit on the account.
 * Errors are PortErrors with fixed messages; upstream bodies are dropped.
 */
import {
	portError,
	type KeyStatus,
	type KeyStorePort,
	type KeyTarget,
	type PortError,
} from "../types.ts";
import { gatewaySlug } from "./available.ts";

export const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
export const DEFAULT_BYOK_ALIAS = "default";
const PAGE_SIZE = 50;
const MAX_PAGES = 20;

export interface GatewayKeyStoreDeps {
	accountId: string;
	apiToken: string;
	fetch?: typeof fetch;
	/** BYOK alias; "default" is the one AI Gateway uses when a request names none. */
	alias?: string;
}

/** The fields this module reads from a provider config. */
interface ProviderConfig {
	id: string;
	provider_slug: string;
	alias: string;
	modified_at: string;
}

const isProviderConfig = (value: unknown): value is ProviderConfig => {
	if (typeof value !== "object" || value === null) return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v["id"] === "string" &&
		typeof v["provider_slug"] === "string" &&
		typeof v["alias"] === "string" &&
		typeof v["modified_at"] === "string"
	);
};

/** Pure: a provider config → KeyStatus. Reads only modified_at. */
export const configStatus = (config: ProviderConfig | null): KeyStatus =>
	config === null
		? { set: false, store: null, updatedAt: null }
		: { set: true, store: "secrets-store", updatedAt: config.modified_at };

/** Pure: an HTTP status → a PortError with a message safe to show. */
export const gatewayError = (status: number): PortError => {
	if (status === 401 || status === 403) {
		return portError(
			"forbidden",
			"The Cloudflare API token can't manage this gateway's keys. It needs AI Gateway Edit and Secrets Store Edit.",
		);
	}
	if (status === 404) return portError("not-found", "AI Gateway not found in this account.");
	if (status === 409) return portError("conflict", "AI Gateway already has a key with this alias.");
	if (status === 400 || status === 422) {
		return portError(
			"invalid",
			"AI Gateway rejected the key. Check the gateway has authentication on.",
		);
	}
	return portError("unavailable", "The Cloudflare API is unavailable. Try again.");
};

const requireTarget = (target: KeyTarget): { gateway: string; slug: string } => {
	const slug = gatewaySlug(target.provider);
	if (slug === null) {
		throw portError("invalid", `AI Gateway can't hold a key for ${target.provider}.`);
	}
	if (target.gateway === undefined) {
		throw portError("invalid", "Secrets Store keys need an AI Gateway in the settings.");
	}
	return { gateway: target.gateway, slug };
};

export const createGatewayKeyStore = (deps: GatewayKeyStoreDeps): KeyStorePort => {
	const send = deps.fetch ?? fetch;
	const alias = deps.alias ?? DEFAULT_BYOK_ALIAS;
	const base = (gateway: string): string =>
		`${CLOUDFLARE_API}/accounts/${encodeURIComponent(deps.accountId)}/ai-gateway/gateways/${encodeURIComponent(gateway)}/provider_configs`;

	/** One Cloudflare API call; returns the envelope's `result`. */
	const call = async (url: string, init: { method: string; body?: unknown }): Promise<unknown> => {
		let response: Response;
		try {
			response = await send(url, {
				method: init.method,
				headers: {
					authorization: `Bearer ${deps.apiToken}`,
					...(init.body === undefined ? {} : { "content-type": "application/json" }),
				},
				...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
			});
		} catch {
			throw portError("unavailable", "The Cloudflare API is unavailable. Try again.");
		}
		if (!response.ok) {
			await response.body?.cancel();
			throw gatewayError(response.status);
		}
		const envelope = (await response.json().catch(() => null)) as {
			success?: unknown;
			result?: unknown;
		} | null;
		if (envelope === null || envelope.success !== true) {
			throw portError("unavailable", "The Cloudflare API returned an unexpected answer.");
		}
		return envelope.result;
	};

	const find = async (gateway: string, slug: string): Promise<ProviderConfig | null> => {
		for (let page = 1; page <= MAX_PAGES; page += 1) {
			const result = await call(`${base(gateway)}?page=${page}&per_page=${PAGE_SIZE}`, {
				method: "GET",
			});
			const configs = Array.isArray(result) ? result.filter(isProviderConfig) : [];
			const match = configs.find((c) => c.provider_slug === slug && c.alias === alias);
			if (match) return match;
			if (!Array.isArray(result) || result.length < PAGE_SIZE) return null;
		}
		return null;
	};

	return {
		store: "secrets-store",

		async put(target, key) {
			const { gateway, slug } = requireTarget(target);
			const existing = await find(gateway, slug);
			const result = existing
				? await call(`${base(gateway)}/${encodeURIComponent(existing.id)}`, {
						method: "PUT",
						body: { secret: key },
					})
				: await call(base(gateway), {
						method: "POST",
						body: { provider_slug: slug, alias, default_config: true, secret: key },
					});
			if (!isProviderConfig(result)) {
				throw portError("unavailable", "The Cloudflare API returned an unexpected answer.");
			}
			return configStatus(result);
		},

		async status(target) {
			const { gateway, slug } = requireTarget(target);
			return configStatus(await find(gateway, slug));
		},

		async resolve(target) {
			const { gateway } = requireTarget(target);
			return { kind: "gateway-byok", gateway, alias };
		},
	};
};
