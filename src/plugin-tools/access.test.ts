import { describe, expect, test } from "bun:test";
import { PLUGIN_ID, pluginToolAccessSchema, type PluginToolAccess } from "../types.ts";
import { disablePlugin, enablePlugin, offered, setToolAccess, toolAccess } from "./access.ts";
import { pluginToolFixture } from "./test-fixtures.ts";

const empty: PluginToolAccess = pluginToolAccessSchema.parse({});

const list = pluginToolFixture();
const remove = pluginToolFixture({ name: "delete_submission", destructive: true });
const shopOrders = pluginToolFixture({ pluginId: "shop", name: "list_orders" });
const catalog = [list, remove, shopOrders];

const names = (tools: ReturnType<typeof offered>) => tools.map((tool) => tool.info.mcpName);

describe("offered", () => {
	test("nothing is offered by default", () => {
		expect(offered(empty, catalog)).toEqual([]);
	});

	test("enabling one plugin offers only its tools, each needing approval", () => {
		const access = enablePlugin(empty, "forms", [list, remove]);
		const tools = offered(access, catalog);
		expect(names(tools)).toEqual(["forms__list_submissions", "forms__delete_submission"]);
		expect(tools.every((tool) => tool.approval)).toBe(true);
	});

	test("a tool the plugin adds later stays off", () => {
		const access = enablePlugin(empty, "forms", [list]);
		expect(names(offered(access, catalog))).toEqual(["forms__list_submissions"]);
	});

	test("a disabled plugin offers nothing, whatever its tools say", () => {
		const access = disablePlugin(enablePlugin(empty, "forms", [list, remove]), "forms");
		expect(offered(access, catalog)).toEqual([]);
		expect(access.plugins.forms?.tools.delete_submission?.enabled).toBe(true);
	});

	test("turning one tool off leaves the others", () => {
		const access = setToolAccess(
			enablePlugin(empty, "forms", [list, remove]),
			"forms",
			remove.name,
			{
				enabled: false,
			},
		);
		expect(names(offered(access, catalog))).toEqual(["forms__list_submissions"]);
	});

	test("approval turned off for one tool only", () => {
		const access = setToolAccess(enablePlugin(empty, "forms", [list, remove]), "forms", list.name, {
			approval: false,
		});
		const tools = offered(access, catalog);
		expect(tools.find((tool) => tool.info.name === list.name)?.approval).toBe(false);
		expect(tools.find((tool) => tool.info.name === remove.name)?.approval).toBe(true);
	});

	test("approval defaults on for a stored tool without the flag", () => {
		const access = pluginToolAccessSchema.parse({
			plugins: { forms: { enabled: true, tools: { list_submissions: { enabled: true } } } },
		});
		expect(offered(access, catalog)).toEqual([{ info: list, approval: true }]);
	});

	test("this plugin's own tools are never offered", () => {
		const ownTool = pluginToolFixture({ pluginId: PLUGIN_ID, name: "chat" });
		const access = pluginToolAccessSchema.parse({
			plugins: { [PLUGIN_ID]: { enabled: true, tools: { chat: { enabled: true } } } },
		});
		expect(offered(access, [ownTool])).toEqual([]);
		expect(enablePlugin(empty, PLUGIN_ID, [ownTool])).toBe(empty);
		expect(toolAccess(access, PLUGIN_ID, "chat")).toBeNull();
	});
});

describe("access edits", () => {
	test("enablePlugin keeps choices for tools it doesn't list", () => {
		const first = setToolAccess(empty, "forms", "old_tool", { enabled: true, approval: false });
		const access = enablePlugin(first, "forms", [list]);
		expect(access.plugins.forms).toEqual({
			enabled: true,
			tools: {
				old_tool: { enabled: true, approval: false },
				list_submissions: { enabled: true, approval: true },
			},
		});
	});

	test("setToolAccess on a new tool starts off with approval on", () => {
		const access = setToolAccess(empty, "forms", list.name, { approval: false });
		expect(access.plugins.forms).toEqual({
			enabled: false,
			tools: { list_submissions: { enabled: false, approval: false } },
		});
	});

	test("disablePlugin on an unknown plugin changes nothing", () => {
		expect(disablePlugin(empty, "forms")).toBe(empty);
	});

	test("results still parse with the schema", () => {
		const access = setToolAccess(enablePlugin(empty, "forms", [list]), "shop", "x", {});
		expect(pluginToolAccessSchema.parse(access)).toEqual(access);
	});
});
