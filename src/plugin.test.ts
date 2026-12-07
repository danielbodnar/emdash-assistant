import { describe, expect, test } from "bun:test";
import { pluginDescriptor } from "./index.ts";
import { resolveOptions } from "./options.ts";
import createPluginDefault, { createPlugin } from "./plugin.ts";
import {
	CONFIG_COLLECTIONS,
	EXTENSION_ROUTES,
	KEY_ROUTE,
	PLUGIN_ID,
	PLUGIN_VERSION,
	SETTINGS_ROUTE,
} from "./types.ts";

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
		expect<unknown>(plugin.storage).toEqual(descriptor.storage ?? {});
		expect(plugin.admin.entry).toBe(descriptor.adminEntry);
		expect(plugin.admin.pages).toEqual(descriptor.adminPages);
	});

	test("asks for no content capabilities: content runs as the signed-in user", () => {
		expect(plugin.capabilities.filter((c) => c.startsWith("content:"))).toEqual([]);
	});

	test("asks for unrestricted requests: admins choose MCP, skill, bundle and search hosts", () => {
		expect(plugin.capabilities).toContain("network:request:unrestricted");
	});

	test("declares every config collection with its indexes", () => {
		expect(Object.keys(plugin.storage).toSorted()).toEqual(
			Object.keys(CONFIG_COLLECTIONS).toSorted(),
		);
		for (const [name, spec] of Object.entries(CONFIG_COLLECTIONS)) {
			expect(plugin.storage[name]).toEqual({
				indexes: [...spec.indexes],
				uniqueIndexes: [...spec.uniqueIndexes],
			});
		}
	});

	test("has the settings and every extension route, each plugins:manage and not public", () => {
		expect(Object.keys(plugin.routes).toSorted()).toEqual(
			[KEY_ROUTE, SETTINGS_ROUTE, ...Object.values(EXTENSION_ROUTES)].toSorted(),
		);
		for (const route of Object.values(plugin.routes)) {
			expect(route.permission).toBe("plugins:manage");
			expect(route.public).not.toBe(true);
		}
	});

	test("declares no settingsSchema", () => {
		expect(plugin.admin.settingsSchema).toBeUndefined();
	});
});
