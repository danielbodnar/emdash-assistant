import { describe, expect, test } from "bun:test";
import type { AstroIntegration } from "astro";
import {
	assistantIntegration,
	clientModuleSource,
	clientOptions,
	ENDPOINT_ENTRYPOINT,
	optionsModuleSource,
	optionsVitePlugin,
	PLUGIN_TOOLS_ENTRYPOINT,
} from "./integration.ts";
import { resolveOptions } from "./options.ts";
import { CLIENT_OPTIONS_MODULE_ID, OPTIONS_MODULE_ID } from "./types.ts";

type SetupParams = Parameters<NonNullable<AstroIntegration["hooks"]["astro:config:setup"]>>[0];

const runSetup = async (integration: AstroIntegration) => {
	const routes: unknown[] = [];
	const configs: unknown[] = [];
	const setup = integration.hooks["astro:config:setup"];
	await setup?.({
		injectRoute: (route: unknown) => routes.push(route),
		updateConfig: (config: unknown) => {
			configs.push(config);
			return {} as never;
		},
	} as unknown as SetupParams);
	return { routes, configs };
};

describe("assistantIntegration", () => {
	test("injects the chat and plugin tool endpoints, not prerendered", async () => {
		const { routes } = await runSetup(assistantIntegration(resolveOptions()));
		expect(routes).toEqual([
			{ pattern: "/_emdash-assistant/chat", entrypoint: ENDPOINT_ENTRYPOINT, prerender: false },
			{
				pattern: "/_emdash-assistant/chat/plugin-tools",
				entrypoint: PLUGIN_TOOLS_ENTRYPOINT,
				prerender: false,
			},
		]);
		expect(ENDPOINT_ENTRYPOINT).toBe("emdash-assistant/endpoint");
		expect(PLUGIN_TOOLS_ENTRYPOINT).toBe("emdash-assistant/plugin-tools-endpoint");
	});

	test("uses a configured chat path", async () => {
		const { routes } = await runSetup(
			assistantIntegration(resolveOptions({ chatPath: "/ai/chat" })),
		);
		expect(routes).toMatchObject([{ pattern: "/ai/chat" }, { pattern: "/ai/chat/plugin-tools" }]);
	});

	test("adds the options plugin and keeps the package out of pre-bundling", async () => {
		const { configs } = await runSetup(assistantIntegration(resolveOptions()));
		expect(configs).toHaveLength(1);
		const vite = (configs[0] as { vite: Record<string, unknown> }).vite;
		expect(vite["plugins"]).toHaveLength(1);
		expect(vite["ssr"]).toMatchObject({
			noExternal: ["emdash-assistant"],
			optimizeDeps: { exclude: [OPTIONS_MODULE_ID, CLIENT_OPTIONS_MODULE_ID, "emdash-assistant"] },
		});
	});
});

describe("optionsVitePlugin", () => {
	const options = resolveOptions({ maxSteps: 4 });
	const plugin = optionsVitePlugin(options);

	test("resolves only the options module", () => {
		const resolved = plugin.resolveId(OPTIONS_MODULE_ID);
		expect(resolved).toBe(`\0${OPTIONS_MODULE_ID}`);
		expect(plugin.resolveId("other")).toBeUndefined();
		expect(plugin.load("other")).toBeUndefined();
	});

	test("loads the resolved options as a default export", async () => {
		const source = plugin.load(plugin.resolveId(OPTIONS_MODULE_ID) ?? "");
		expect(source).toBe(optionsModuleSource(options));
		const url = `data:text/javascript,${encodeURIComponent(source ?? "")}`;
		const mod = (await import(url)) as { default: unknown };
		expect(mod.default).toEqual(options);
	});
});

describe("client options module", () => {
	const options = resolveOptions({
		chatPath: "/ai/chat",
		github: { repo: "acme/site", tokenEnv: "SITE_TOKEN" },
		approvalSecretEnv: "APPROVAL_KEY",
	});
	const plugin = optionsVitePlugin(options);

	test("carries the chat path and nothing else", async () => {
		expect(clientOptions(options)).toEqual({
			chatPath: "/ai/chat",
			pluginToolsPath: "/ai/chat/plugin-tools",
		});
		const source = plugin.load(plugin.resolveId(CLIENT_OPTIONS_MODULE_ID) ?? "") ?? "";
		expect(source).toBe(clientModuleSource(options));
		const mod = (await import(`data:text/javascript,${encodeURIComponent(source)}`)) as {
			default: unknown;
		};
		expect(mod.default).toEqual({ chatPath: "/ai/chat", pluginToolsPath: "/ai/chat/plugin-tools" });
		for (const secretish of ["acme/site", "SITE_TOKEN", "APPROVAL_KEY", "CF_API_TOKEN"]) {
			expect(source).not.toContain(secretish);
		}
	});

	test("is kept out of pre-bundling on both sides", async () => {
		const { configs } = await runSetup(assistantIntegration(options));
		const vite = (configs[0] as { vite: { optimizeDeps: { exclude: string[] } } }).vite;
		expect(vite.optimizeDeps.exclude).toContain(CLIENT_OPTIONS_MODULE_ID);
	});
});
