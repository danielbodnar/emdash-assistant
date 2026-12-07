import { describe, expect, test } from "bun:test";
import pkg from "../package.json" with { type: "json" };
import { pages } from "./admin/index.tsx";
import { emdashAssistant, pluginDescriptor, resolveOptions } from "./index.ts";
import { ADMIN_PAGES } from "./manifest.ts";
import { PLUGIN_ID, PLUGIN_VERSION } from "./types.ts";

describe("emdashAssistant", () => {
	test("returns a native descriptor and the integration, sharing resolved options", () => {
		const { plugin, integration } = emdashAssistant({ chatPath: "/ai/chat" });
		expect(plugin).toMatchObject({
			id: PLUGIN_ID,
			version: PLUGIN_VERSION,
			entrypoint: "emdash-assistant/plugin",
			format: "native",
			adminEntry: "emdash-assistant/admin",
			capabilities: ["network:request:unrestricted", "network:request"],
			allowedHosts: [],
		});
		expect(plugin.options).toEqual(resolveOptions({ chatPath: "/ai/chat" }));
		expect(integration.name).toBe(PLUGIN_ID);
	});

	test("rejects bad options up front", () => {
		expect(() => emdashAssistant({ chatPath: "/_emdash/chat" })).toThrow();
	});

	test("the descriptor survives JSON, as EmDash's generated module needs", () => {
		const descriptor = pluginDescriptor(resolveOptions({ github: { repo: "acme/site" } }));
		expect(JSON.parse(JSON.stringify(descriptor))).toEqual(descriptor);
	});

	test("declares no settingsSchema, so EmDash renders no second settings form", () => {
		expect(pluginDescriptor(resolveOptions())).not.toHaveProperty("settingsSchema");
	});
});

describe("package metadata", () => {
	test("PLUGIN_VERSION matches package.json", () => {
		expect(PLUGIN_VERSION).toBe(pkg.version);
	});

	test("package exports cover every entry EmDash and Astro load", () => {
		expect(Object.keys(pkg.exports).toSorted()).toEqual(
			[
				".",
				"./admin",
				"./endpoint",
				"./integration",
				"./plugin",
				"./plugin-tools-endpoint",
				"./types",
			].toSorted(),
		);
	});

	test("sidebar pages match the admin entry's pages", () => {
		expect(ADMIN_PAGES.map((p) => p.path).toSorted()).toEqual(Object.keys(pages).toSorted());
		for (const component of Object.values(pages)) expect(typeof component).toBe("function");
	});
});
