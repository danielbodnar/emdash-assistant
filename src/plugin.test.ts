import { describe, expect, test } from "bun:test";
import { pluginDescriptor } from "./index.ts";
import { resolveOptions } from "./options.ts";
import createPluginDefault, { createPlugin } from "./plugin.ts";
import { KEY_ROUTE, PLUGIN_ID, PLUGIN_VERSION, SETTINGS_ROUTE } from "./types.ts";

const options = resolveOptions();
const plugin = createPlugin(options);

describe("createPlugin", () => {
	test("is the named export EmDash imports, and the default", () => {
		expect(createPluginDefault).toBe(createPlugin);
	});

	test("matches the descriptor in astro.config", () => {
		const descriptor = pluginDescriptor(options);
		expect(plugin.id).toBe(PLUGIN_ID);
		expect(plugin.version).toBe(PLUGIN_VERSION);
		expect<readonly string[]>(plugin.capabilities).toEqual(descriptor.capabilities ?? []);
		expect(plugin.allowedHosts).toEqual(descriptor.allowedHosts ?? []);
		expect(plugin.admin.entry).toBe(descriptor.adminEntry);
		expect(plugin.admin.pages).toEqual(descriptor.adminPages);
	});

	test("asks for no content capabilities: content runs as the signed-in user", () => {
		expect(plugin.capabilities.filter((c) => c.startsWith("content:"))).toEqual([]);
	});

	test("has only the settings routes, each limited to plugins:manage and not public", () => {
		expect(Object.keys(plugin.routes).toSorted()).toEqual([KEY_ROUTE, SETTINGS_ROUTE].toSorted());
		for (const route of Object.values(plugin.routes)) {
			expect(route.permission).toBe("plugins:manage");
			expect(route.public).not.toBe(true);
		}
	});

	test("declares no settingsSchema", () => {
		expect(plugin.admin.settingsSchema).toBeUndefined();
	});
});
