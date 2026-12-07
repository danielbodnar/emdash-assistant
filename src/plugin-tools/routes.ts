/**
 * Plugin tools settings route: GET reads the admin's access settings, POST
 * replaces them. The tool catalog itself comes from the injected endpoint
 * (src/endpoint/plugin-tools.ts), because plugin routes have no locals.emdash.
 */
import {
	EXTENSION_ROUTES,
	pluginToolAccessSchema,
	portError,
	type ExtensionRoutes,
} from "../types.ts";

export const pluginToolRoutes: ExtensionRoutes = {
	[EXTENSION_ROUTES.pluginTools]: {
		methods: ["GET", "POST"],
		handler: async (deps, input, method) => {
			if (method === "GET") return deps.config.pluginTools.get();
			const parsed = pluginToolAccessSchema.safeParse(input);
			if (!parsed.success) throw portError("invalid", "Those plugin tool settings aren't valid.");
			return deps.config.pluginTools.set(parsed.data);
		},
	},
};
