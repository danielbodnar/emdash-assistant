import { describe, expect, test } from "bun:test";
import type { ToolSet } from "ai";
import { memoryConfigStore, memorySecretPort } from "../config/test-fixtures.ts";
import { makeUser } from "../endpoint/test-fixtures.ts";
import { resolveOptions } from "../options.ts";
import {
	EXTENSION_LIMITS,
	PLUGIN_ID,
	pluginToolAccessSchema,
	portError,
	providerSettingsSchema,
	type ExtensionContext,
	type PluginToolAccess,
	type PluginToolsPort,
} from "../types.ts";
import { enablePlugin, setToolAccess } from "./access.ts";
import { PLUGIN_TOOLS_UNAVAILABLE, PLUGIN_TOOL_INSTRUCTION, pluginToolSource } from "./source.ts";
import { fakePluginToolsPort, pluginToolFixture } from "./test-fixtures.ts";

const list = pluginToolFixture();
const remove = pluginToolFixture({ name: "delete_submission", destructive: true });
const orders = pluginToolFixture({ pluginId: "shop", name: "list_orders" });
const own = pluginToolFixture({ pluginId: PLUGIN_ID, name: "chat" });
const catalog = [list, remove, orders, own];

const formsOn = enablePlugin(pluginToolAccessSchema.parse({}), "forms", [list, remove]);

const warnings: string[] = [];

const context = (
	port: PluginToolsPort | null,
	access: PluginToolAccess = formsOn,
	over: Partial<ExtensionContext> = {},
): ExtensionContext => ({
	user: makeUser("admin"),
	can: () => true,
	provider: providerSettingsSchema.parse({ provider: "anthropic", model: "claude" }),
	config: memoryConfigStore({ pluginTools: access }),
	secrets: memorySecretPort(),
	env: {},
	options: resolveOptions(),
	fetch: (async () => new Response(null)) as unknown as typeof fetch,
	signal: new AbortController().signal,
	now: () => new Date("2026-12-06T00:00:00.000Z"),
	enabledBundleIds: new Set(),
	enabledBundles: [],
	pluginTools: port,
	approvalsAvailable: true,
	log: { warn: (event) => warnings.push(event) },
	...over,
});

const run = (tool: ToolSet[string] | undefined, input: unknown) =>
	tool?.execute?.(input, { toolCallId: "call-1", messages: [], context: {} } as never);

describe("pluginToolSource", () => {
	test("no port, no tools", async () => {
		const contribution = await pluginToolSource(context(null));
		expect(contribution.source).toBe("plugins");
		expect(contribution.tools).toEqual({});
		expect(contribution.instructions).toEqual([]);
	});

	test("nothing is offered until an admin enables a plugin", async () => {
		const port = fakePluginToolsPort(catalog);
		const contribution = await pluginToolSource(context(port, pluginToolAccessSchema.parse({})));
		expect(contribution.tools).toEqual({});
	});

	test("offers the enabled plugin's tools, each needing approval", async () => {
		const contribution = await pluginToolSource(context(fakePluginToolsPort(catalog)));
		expect(Object.keys(contribution.tools)).toEqual([
			"plugin__forms__list_submissions",
			"plugin__forms__delete_submission",
		]);
		expect([...contribution.approval]).toEqual([
			"plugin__forms__list_submissions",
			"plugin__forms__delete_submission",
		]);
		expect(contribution.instructions).toEqual([PLUGIN_TOOL_INSTRUCTION]);
		expect(contribution.tools.plugin__forms__delete_submission?.description).toContain(
			"can change or delete data",
		);
	});

	test("approval off for one tool leaves the other needing approval", async () => {
		const access = setToolAccess(formsOn, "forms", list.name, { approval: false });
		const contribution = await pluginToolSource(context(fakePluginToolsPort(catalog), access));
		expect([...contribution.approval]).toEqual(["plugin__forms__delete_submission"]);
	});

	test("without the approval secret only tools without approval are offered", async () => {
		const access = setToolAccess(formsOn, "forms", list.name, { approval: false });
		const contribution = await pluginToolSource(
			context(fakePluginToolsPort(catalog), access, { approvalsAvailable: false }),
		);
		expect(Object.keys(contribution.tools)).toEqual(["plugin__forms__list_submissions"]);
		expect(contribution.approval.size).toBe(0);
	});

	test("this plugin's own tools are never offered", async () => {
		const access = pluginToolAccessSchema.parse({
			plugins: { [PLUGIN_ID]: { enabled: true, tools: { chat: { enabled: true } } } },
		});
		const contribution = await pluginToolSource(context(fakePluginToolsPort(catalog), access));
		expect(contribution.tools).toEqual({});
	});

	test("a port that can't list contributes one line and no tools", async () => {
		const port: PluginToolsPort = {
			list: async () => {
				throw portError("unavailable", "down");
			},
			call: async () => null,
		};
		const contribution = await pluginToolSource(context(port));
		expect(contribution.tools).toEqual({});
		expect(contribution.instructions).toEqual([PLUGIN_TOOLS_UNAVAILABLE]);
		expect(warnings).toContain("plugin-tools.unavailable");
	});

	test("a call goes through the port and comes back marked untrusted", async () => {
		const port = fakePluginToolsPort(catalog, async () => ({ items: [1, 2] }));
		const contribution = await pluginToolSource(context(port));
		const result = await run(contribution.tools.plugin__forms__list_submissions, {
			form: "contact",
		});
		expect(port.calls).toEqual([{ mcpName: "forms__list_submissions", args: { form: "contact" } }]);
		expect(result).toEqual({
			untrusted: true,
			source: "forms__list_submissions",
			data: { items: [1, 2] },
		});
	});

	test("large results are capped", async () => {
		const big = "z".repeat(EXTENSION_LIMITS.mcpResultChars + 100);
		const port = fakePluginToolsPort(catalog, async () => ({ big }));
		const contribution = await pluginToolSource(context(port));
		const result = (await run(contribution.tools.plugin__forms__list_submissions, {})) as {
			truncated?: boolean;
			text?: string;
		};
		expect(result.truncated).toBe(true);
		expect(result.text).toHaveLength(EXTENSION_LIMITS.mcpResultChars);
	});

	test("a permission error reaches the model as a short message", async () => {
		const port = fakePluginToolsPort(catalog, async () => {
			throw portError("forbidden", "Insufficient permission: requires plugins:manage");
		});
		const contribution = await pluginToolSource(context(port));
		const failure = await Promise.resolve(
			run(contribution.tools.plugin__forms__delete_submission, {}),
		).catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(Error);
		expect((failure as Error).message).toBe(
			"Permission denied: Insufficient permission: requires plugins:manage",
		);
	});

	test("the request's signal reaches the port", async () => {
		const controller = new AbortController();
		let seen: AbortSignal | undefined;
		const port = fakePluginToolsPort(catalog, async (_call, signal) => {
			seen = signal;
			return null;
		});
		const contribution = await pluginToolSource(
			context(port, formsOn, { signal: controller.signal }),
		);
		await run(contribution.tools.plugin__forms__list_submissions, {});
		expect(seen?.aborted).toBe(false);
		controller.abort();
		expect(seen?.aborted).toBe(true);
	});
});
