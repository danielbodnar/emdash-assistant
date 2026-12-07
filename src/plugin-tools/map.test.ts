import { describe, expect, test } from "bun:test";
import { PLUGIN_ID, isPortError } from "../types.ts";
import {
	catalogEntry,
	schemasFromToolsList,
	toPluginToolInfos,
	toolsListBody,
	untrustedResult,
	type EmDashPluginTool,
} from "./map.ts";
import { pluginToolFixture } from "./test-fixtures.ts";

const schema = { type: "object", properties: { form: { type: "string" } } };

const listResponse = (tools: unknown[]) => ({
	jsonrpc: "2.0" as const,
	id: 1,
	result: { tools },
});

const emdashTool = (overrides: Partial<EmDashPluginTool> = {}): EmDashPluginTool => ({
	pluginId: "forms",
	name: "list_submissions",
	mcpName: "forms__list_submissions",
	description: "List form submissions.",
	permission: "plugins:read",
	destructive: false,
	...overrides,
});

describe("toolsListBody", () => {
	test("is a JSON-RPC tools/list request", () => {
		expect(JSON.parse(toolsListBody(7))).toEqual({
			jsonrpc: "2.0",
			id: 7,
			method: "tools/list",
			params: {},
		});
	});
});

describe("schemasFromToolsList", () => {
	test("maps tool names to input schemas", () => {
		const schemas = schemasFromToolsList(
			listResponse([
				{ name: "forms__list_submissions", inputSchema: schema },
				{ name: "content_list", inputSchema: { type: "object" } },
			]),
		);
		expect(schemas.get("forms__list_submissions")).toEqual(schema);
		expect(schemas.has("content_list")).toBe(true);
	});

	test("a tool without an object schema gets any object", () => {
		const schemas = schemasFromToolsList(
			listResponse([{ name: "a" }, { name: "b", inputSchema: { type: "string" } }, { nope: 1 }]),
		);
		expect(schemas.get("a")).toEqual({ type: "object" });
		expect(schemas.get("b")).toEqual({ type: "object" });
		expect(schemas.size).toBe(2);
	});

	test("a missing or failed response is unavailable", () => {
		for (const response of [
			undefined,
			{ jsonrpc: "2.0" as const, id: 1, error: { code: -32603, message: "boom" } },
		]) {
			const failure = (() => {
				try {
					return schemasFromToolsList(response);
				} catch (error) {
					return error;
				}
			})();
			expect(isPortError(failure) && failure.code).toBe("unavailable");
		}
	});
});

describe("toPluginToolInfos", () => {
	const schemas = new Map<string, Record<string, unknown>>([
		["forms__list_submissions", schema],
		[`${PLUGIN_ID}__chat`, { type: "object" }],
	]);

	test("joins EmDash's tool list with the schemas", () => {
		expect(toPluginToolInfos([emdashTool()], schemas)).toEqual([
			pluginToolFixture({ inputSchema: schema }),
		]);
	});

	test("leaves out this plugin's own tools", () => {
		const own = emdashTool({ pluginId: PLUGIN_ID, name: "chat", mcpName: `${PLUGIN_ID}__chat` });
		expect(toPluginToolInfos([own], schemas)).toEqual([]);
	});

	test("leaves out tools EmDash didn't register", () => {
		const missing = emdashTool({ name: "gone", mcpName: "forms__gone" });
		expect(toPluginToolInfos([missing], schemas)).toEqual([]);
	});

	test("an empty permission becomes null", () => {
		const [info] = toPluginToolInfos([emdashTool({ permission: "" })], schemas);
		expect(info?.permission).toBeNull();
	});
});

describe("catalogEntry", () => {
	test("drops the input schema", () => {
		const entry = catalogEntry(pluginToolFixture());
		expect(entry).toEqual({
			pluginId: "forms",
			name: "list_submissions",
			mcpName: "forms__list_submissions",
			description: "List form submissions.",
			destructive: false,
			permission: "plugins:read",
		});
		expect("inputSchema" in entry).toBe(false);
	});
});

describe("untrustedResult", () => {
	test("small results pass through, marked untrusted", () => {
		expect(untrustedResult("forms__x", { a: 1 }, 100)).toEqual({
			untrusted: true,
			source: "forms__x",
			data: { a: 1 },
		});
	});

	test("large results become capped JSON text", () => {
		const result = untrustedResult("forms__x", { text: "y".repeat(500) }, 50);
		expect(result).toEqual({
			untrusted: true,
			source: "forms__x",
			truncated: true,
			text: JSON.stringify({ text: "y".repeat(500) }).slice(0, 50),
		});
	});
});
