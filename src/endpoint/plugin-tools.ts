/**
 * GET on the injected plugin tool catalog endpoint (`${chatPath}/plugin-tools`).
 *
 * Admin only (plugins:manage). Answers PluginToolCatalog with no-store: the
 * other plugins' MCP tools EmDash exposes now, without input schemas.
 * Refusals are plain text; a failure to list is a fixed 503 message.
 */
import { catalogEntry } from "../plugin-tools/map.ts";
import {
	PLUGIN_ID,
	type Permission,
	type PluginToolCatalog,
	type PluginToolsPort,
	type User,
} from "../types.ts";
import { GUARD_MESSAGES } from "./guard.ts";
import type { ChatContext } from "./handler.ts";

export interface PluginToolsEndpointDeps {
	port(ctx: ChatContext): PluginToolsPort | null;
	can(user: User, permission: Permission): boolean;
}

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

export const CATALOG_MESSAGES = {
	method: "Use GET.",
	forbidden: "Your account doesn't have permission to manage plugins.",
	unavailable: "The plugin tool list isn't available right now. Try again later.",
} as const;

const refuse = (status: number, message: string, headers: Record<string, string> = {}): Response =>
	new Response(message, {
		status,
		headers: { "Content-Type": "text/plain; charset=utf-8", ...NO_STORE, ...headers },
	});

export const handlePluginToolCatalog = async (
	ctx: ChatContext,
	deps: PluginToolsEndpointDeps,
): Promise<Response> => {
	if (ctx.request.method !== "GET") return refuse(405, CATALOG_MESSAGES.method, { Allow: "GET" });
	const user = (ctx.locals as { user?: User }).user;
	if (!user) return refuse(401, GUARD_MESSAGES.unauthenticated);
	if (user.disabled) return refuse(403, GUARD_MESSAGES.disabled);
	if (!deps.can(user, "plugins:manage")) return refuse(403, CATALOG_MESSAGES.forbidden);

	const port = deps.port(ctx);
	if (!port) return Response.json({ tools: [] } satisfies PluginToolCatalog, { headers: NO_STORE });
	try {
		const tools = await port.list();
		const catalog: PluginToolCatalog = {
			tools: tools.filter((tool) => tool.pluginId !== PLUGIN_ID).map(catalogEntry),
		};
		return Response.json(catalog, { headers: NO_STORE });
	} catch {
		return refuse(503, CATALOG_MESSAGES.unavailable);
	}
};
