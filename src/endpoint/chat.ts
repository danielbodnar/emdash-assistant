/**
 * Streaming chat endpoint, injected at the configured chat path by the Astro
 * integration. Options arrive through the integration's virtual module.
 *
 * GET returns ChatStatus for the chat page. POST streams an AI SDK v7 UI
 * message stream. Request handling is in handler.ts; production
 * dependencies are in wiring.ts.
 */
import type { APIRoute } from "astro";
import options from "virtual:emdash-assistant/options";
import { createChatHandlers } from "./handler.ts";
import { productionDeps } from "./wiring.ts";

export const prerender = false;

const handlers = createChatHandlers(productionDeps(options));

export const GET: APIRoute = (context) => handlers.GET(context);
export const POST: APIRoute = (context) => handlers.POST(context);
export const ALL: APIRoute = (context) => handlers.ALL(context);
