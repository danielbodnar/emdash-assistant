/**
 * Plugin tool catalog endpoint, injected at `${chatPath}/plugin-tools` by the
 * Astro integration. Admin only; the handler is in plugin-tools.ts.
 */
import { hasPermission } from "@emdash-cms/auth";
import type { APIRoute } from "astro";
import { createPluginToolsPort } from "../plugin-tools/port.ts";
import { handlePluginToolCatalog } from "./plugin-tools.ts";

export const prerender = false;

export const ALL: APIRoute = (context) =>
	handlePluginToolCatalog(
		{ request: context.request, locals: context.locals, site: context.site, cache: context.cache },
		{
			port: (ctx) =>
				createPluginToolsPort({
					locals: ctx.locals,
					cache: ctx.cache,
					origin: new URL(ctx.request.url).origin,
				}),
			can: (user, permission) => hasPermission(user, permission),
		},
	);
