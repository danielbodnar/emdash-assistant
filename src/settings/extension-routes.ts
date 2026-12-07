/**
 * Adapts ExtensionRoutes to EmDash PluginRoutes.
 *
 * - Every route needs `plugins:manage`. EmDash checks it before dispatch and
 *   the handler checks it again with `canManageSettings`.
 * - The method comes from the request. One the route doesn't take is a 405.
 * - Handlers get deps built per request by the factory, and `ctx.input`.
 * - PortErrors become route errors with their safe message and status;
 *   anything else is a generic 500. Inputs are never logged.
 */
import { PluginRouteError, type PluginRoute, type RouteContext } from "emdash";
import type {
	ExtensionRoute,
	ExtensionRouteDeps,
	ExtensionRouteMethod,
	ExtensionRoutes,
} from "../types.ts";
import { canManageSettings, toRouteError } from "./routes.ts";

export type ExtensionDepsFactory = (ctx: RouteContext) => Promise<ExtensionRouteDeps>;

/** Pure: the request method, if the route takes it. */
export const routeMethod = (route: ExtensionRoute, method: string): ExtensionRouteMethod | null => {
	const upper = method.toUpperCase();
	return (route.methods as readonly string[]).includes(upper)
		? (upper as ExtensionRouteMethod)
		: null;
};

const methodNotAllowed = () =>
	new PluginRouteError("METHOD_NOT_ALLOWED", "That method isn't allowed here.", 405);

const adapt = (route: ExtensionRoute, depsFactory: ExtensionDepsFactory): PluginRoute => ({
	methods: [...route.methods],
	permission: "plugins:manage",
	handler: async (ctx: RouteContext) => {
		try {
			if (!canManageSettings(ctx.user)) throw PluginRouteError.forbidden();
			const method = routeMethod(route, ctx.request.method);
			if (method === null) throw methodNotAllowed();
			const deps = await depsFactory(ctx);
			return await route.handler(deps, ctx.input, method);
		} catch (error) {
			throw error instanceof PluginRouteError ? error : toRouteError(error);
		}
	},
});

export const extensionPluginRoutes = (
	routes: ExtensionRoutes,
	depsFactory: ExtensionDepsFactory,
): Record<string, PluginRoute> =>
	Object.fromEntries(
		Object.entries(routes).flatMap(([name, route]) =>
			route === undefined ? [] : [[name, adapt(route, depsFactory)]],
		),
	);
