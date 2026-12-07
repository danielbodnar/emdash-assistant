/**
 * Browser calls to the plugin's extension routes, for every settings section.
 *
 * Same transport as api.ts: `X-EmDash-Request: 1`, same-origin credentials,
 * EmDash's `{ success, data }` envelope, and a Result instead of a throw.
 * Answers are parsed with the caller's schema; a mismatch is an error.
 */
import type { z } from "zod";
import type { ExtensionRouteName } from "../../types.ts";
import { parseWith, pluginRoutePath, requestJson, type ApiResult, type Fetch } from "../api.ts";

export interface RouteCall {
	method?: "GET" | "POST";
	body?: unknown;
}

export type CallRoute = <T>(
	route: ExtensionRouteName,
	call: RouteCall,
	schema: z.ZodType<T>,
) => Promise<ApiResult<T>>;

export const createRouteClient =
	(fetchImpl: Fetch = (input, init) => fetch(input, init)): CallRoute =>
	async (route, call, schema) =>
		parseWith(
			schema,
			await requestJson(fetchImpl, pluginRoutePath(route), {
				method: call.method ?? (call.body === undefined ? "GET" : "POST"),
				...(call.body === undefined ? {} : { body: call.body }),
			}),
		);
