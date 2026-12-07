import { describe, expect, test } from "bun:test";
import { enablePlugin, setToolAccess } from "../../plugin-tools/access.ts";
import { catalogEntry } from "../../plugin-tools/map.ts";
import { pluginToolFixture } from "../../plugin-tools/test-fixtures.ts";
import { PLUGIN_ID, pluginToolAccessSchema } from "../../types.ts";
import { groupByPlugin, offeredCount, pluginToolCatalogSchema } from "./view.ts";

const list = catalogEntry(pluginToolFixture());
const remove = catalogEntry(pluginToolFixture({ name: "delete_submission", destructive: true }));
const orders = catalogEntry(pluginToolFixture({ pluginId: "shop", name: "list_orders" }));
const own = catalogEntry(pluginToolFixture({ pluginId: PLUGIN_ID, name: "chat" }));
const catalog = { tools: [orders, list, remove, own] };
const empty = pluginToolAccessSchema.parse({});

describe("groupByPlugin", () => {
	test("groups by plugin, sorted, everything off by default", () => {
		expect(groupByPlugin(catalog, empty)).toEqual([
			{
				pluginId: "forms",
				enabled: false,
				tools: [
					{ entry: remove, enabled: false, approval: true },
					{ entry: list, enabled: false, approval: true },
				],
			},
			{
				pluginId: "shop",
				enabled: false,
				tools: [{ entry: orders, enabled: false, approval: true }],
			},
		]);
	});

	test("shows stored switches", () => {
		const access = setToolAccess(enablePlugin(empty, "forms", [list]), "forms", list.name, {
			approval: false,
		});
		const [forms] = groupByPlugin(catalog, access);
		expect(forms?.enabled).toBe(true);
		expect(forms?.tools.find((row) => row.entry.name === list.name)).toMatchObject({
			enabled: true,
			approval: false,
		});
		expect(forms?.tools.find((row) => row.entry.name === remove.name)?.enabled).toBe(false);
	});

	test("a plugin missing from the catalog isn't shown, even with stored access", () => {
		const access = enablePlugin(empty, "gone", [{ name: "x" }]);
		expect(groupByPlugin({ tools: [] }, access)).toEqual([]);
	});

	test("this plugin is never shown", () => {
		expect(groupByPlugin({ tools: [own] }, empty)).toEqual([]);
	});
});

describe("offeredCount", () => {
	test("counts tools offered now", () => {
		const access = enablePlugin(empty, "forms", [list]);
		const [forms] = groupByPlugin(catalog, access);
		expect(forms && offeredCount(forms, access)).toBe(1);
		const off = groupByPlugin(catalog, empty)[0];
		expect(off && offeredCount(off, empty)).toBe(0);
	});
});

describe("pluginToolCatalogSchema", () => {
	test("parses a catalog answer", () => {
		expect(pluginToolCatalogSchema.parse(catalog)).toEqual(catalog);
	});

	test("refuses entries with missing fields", () => {
		expect(pluginToolCatalogSchema.safeParse({ tools: [{ name: "x" }] }).success).toBe(false);
	});
});
