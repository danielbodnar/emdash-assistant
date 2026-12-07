/**
 * Browser calls from the admin pages: the plugin's private settings routes and
 * the chat endpoint's status check.
 *
 * Every call sends `X-EmDash-Request: 1` (EmDash's CSRF header for cookie
 * sessions) with same-origin credentials. Calls return a Result instead of
 * throwing, and error messages are safe to show.
 */
import { z } from "zod";
import {
	EXTENSION_LIMITS,
	KEY_ROUTE,
	KEY_STORES,
	PLUGIN_ID,
	ROLE_NAMES,
	SETTINGS_ROUTE,
	providerSettingsSchema,
} from "../types.ts";
import type { ChatStatus, KeyStatus, ProviderSettingsInput, SettingsView } from "../types.ts";

export const API_BASE = "/_emdash/api";
export const ADMIN_BASE = "/_emdash/admin";
export const REQUEST_HEADERS = { "X-EmDash-Request": "1" } as const;

export const pluginRoutePath = (route: string): string =>
	`${API_BASE}/plugins/${PLUGIN_ID}/${route}`;

/** Admin URL of one of this plugin's pages, e.g. "/settings". */
export const pluginPageHref = (page: string): string =>
	`${ADMIN_BASE}/plugins/${PLUGIN_ID}${page === "/" ? "" : page}`;

export type ApiResult<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const keyStatusSchema = z.object({
	set: z.boolean(),
	store: z.enum(KEY_STORES).nullable(),
	updatedAt: z.string().nullable(),
});

const settingsViewSchema = z.object({
	settings: providerSettingsSchema.nullable(),
	key: keyStatusSchema,
	availableKeyStores: z.array(z.enum(KEY_STORES)),
	cloudflareConfigured: z.boolean(),
	minRoleFloor: z.enum(ROLE_NAMES),
	keyError: z.string().max(300).optional(),
});

const presetSummarySchema = z.object({
	command: z.string().max(64),
	label: z.string().max(200),
	description: z.string().max(2000),
	prompt: z.string().max(EXTENSION_LIMITS.presetPromptChars),
	skills: z.array(z.string().max(128)).max(100),
	tools: z.array(z.string().max(128)).max(100),
});

export const chatStatusSchema = z
	.object({
		configured: z.boolean(),
		reason: z.enum(["no-settings", "no-key", "no-binding"]).optional(),
		presets: z.array(presetSummarySchema).max(EXTENSION_LIMITS.presets).optional(),
	})
	.transform(({ configured, reason, presets }): ChatStatus => ({
		configured,
		...(reason ? { reason } : {}),
		...(presets ? { presets } : {}),
	}));

const envelopeSchema = z.union([
	z.object({ success: z.literal(true), data: z.unknown() }),
	z.object({
		success: z.literal(false),
		error: z.object({ code: z.string().optional(), message: z.string().optional() }),
	}),
]);

const MAX_SERVER_MESSAGE = 300;

/** Fallback text for a failed call, by status. */
export const statusMessage = (status: number): string => {
	if (status === 401) return "Your session has ended. Sign in again.";
	if (status === 403) return "Your account doesn't have permission for this.";
	if (status === 404) return "The assistant isn't installed on this site.";
	if (status === 413) return "That request is too large.";
	if (status === 429) return "Too many requests. Wait a moment and try again.";
	if (status >= 500) return "The server couldn't complete the request. Try again.";
	return "The request failed.";
};

const safeServerMessage = (message: string | undefined): string | null => {
	const trimmed = message?.trim();
	if (!trimmed || trimmed.length > MAX_SERVER_MESSAGE) return null;
	return trimmed;
};

/**
 * Reads EmDash's `{ success, data }` / `{ success: false, error }` envelope, or
 * a bare JSON body. A 4xx error keeps the server's short message; anything
 * else gets the status text from `statusMessage`.
 */
export const readBody = (status: number, body: unknown): ApiResult<unknown> => {
	const envelope = envelopeSchema.safeParse(body);
	const ok = status >= 200 && status < 300;
	if (envelope.success) {
		if (envelope.data.success && ok) return { ok: true, value: envelope.data.data };
		const serverMessage =
			!envelope.data.success && status >= 400 && status < 500
				? safeServerMessage(envelope.data.error.message)
				: null;
		return { ok: false, status, message: serverMessage ?? statusMessage(status) };
	}
	if (ok) return { ok: true, value: body };
	return { ok: false, status, message: statusMessage(status) };
};

export const parseWith = <T>(schema: z.ZodType<T>, result: ApiResult<unknown>): ApiResult<T> => {
	if (!result.ok) return result;
	const parsed = schema.safeParse(result.value);
	return parsed.success
		? { ok: true, value: parsed.data }
		: { ok: false, status: 502, message: "The server sent an unexpected answer." };
};

export const requestJson = async (
	fetchImpl: Fetch,
	url: string,
	init: { method: "GET" | "POST"; body?: unknown },
): Promise<ApiResult<unknown>> => {
	const headers: Record<string, string> = { ...REQUEST_HEADERS, Accept: "application/json" };
	if (init.body !== undefined) headers["Content-Type"] = "application/json";
	try {
		const response = await fetchImpl(url, {
			method: init.method,
			headers,
			credentials: "same-origin",
			...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
		});
		const body: unknown = await response.json().catch(() => null);
		return readBody(response.status, body);
	} catch {
		return { ok: false, status: 0, message: "Couldn't reach the server. Check the connection." };
	}
};

export interface AdminApi {
	getSettings(): Promise<ApiResult<SettingsView>>;
	saveSettings(input: ProviderSettingsInput): Promise<ApiResult<SettingsView>>;
	/** Sends the key once. The answer carries only its status. */
	saveKey(key: string): Promise<ApiResult<KeyStatus>>;
	chatStatus(chatPath: string): Promise<ApiResult<ChatStatus>>;
}

export const createAdminApi = (
	fetchImpl: Fetch = (input, init) => fetch(input, init),
): AdminApi => ({
	getSettings: async () =>
		parseWith(
			settingsViewSchema,
			await requestJson(fetchImpl, pluginRoutePath(SETTINGS_ROUTE), { method: "GET" }),
		),
	saveSettings: async (input) =>
		parseWith(
			settingsViewSchema,
			await requestJson(fetchImpl, pluginRoutePath(SETTINGS_ROUTE), {
				method: "POST",
				body: input,
			}),
		),
	saveKey: async (key) =>
		parseWith(
			keyStatusSchema,
			await requestJson(fetchImpl, pluginRoutePath(KEY_ROUTE), { method: "POST", body: { key } }),
		),
	chatStatus: async (chatPath) =>
		parseWith(chatStatusSchema, await requestJson(fetchImpl, chatPath, { method: "GET" })),
});
