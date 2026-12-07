import { describe, expect, test } from "bun:test";
import { pluginToolFixture, fakePluginToolsPort } from "../plugin-tools/test-fixtures.ts";
import {
	PLUGIN_ID,
	portError,
	type Permission,
	type PluginToolsPort,
	type User,
} from "../types.ts";
import type { ChatContext } from "./handler.ts";
import { CATALOG_MESSAGES, handlePluginToolCatalog } from "./plugin-tools.ts";
import { ORIGIN, makeUser } from "./test-fixtures.ts";

const PATH = "/_emdash-assistant/chat/plugin-tools";

const ctx = (user: User | undefined, method = "GET"): ChatContext => ({
	request: new Request(`${ORIGIN}${PATH}`, { method }),
	locals: (user ? { user } : {}) as unknown as App.Locals,
	site: undefined,
	cache: undefined,
});

/** plugins:manage for admins only, as EmDash's role table has it. */
const can = (user: User, permission: Permission) =>
	permission === "plugins:manage" ? user.role >= 50 : true;

const deps = (port: PluginToolsPort | null) => ({ port: () => port, can });

const admin = makeUser("admin");
const editor = makeUser("editor");

const catalog = [
	pluginToolFixture(),
	pluginToolFixture({ name: "delete_submission", destructive: true, permission: "plugins:manage" }),
	pluginToolFixture({ pluginId: PLUGIN_ID, name: "chat" }),
];

const noStore = (response: Response) =>
	expect(response.headers.get("Cache-Control")).toBe("private, no-store");

describe("handlePluginToolCatalog", () => {
	test("lists other plugins' tools without input schemas", async () => {
		const response = await handlePluginToolCatalog(ctx(admin), deps(fakePluginToolsPort(catalog)));
		expect(response.status).toBe(200);
		noStore(response);
		const body = (await response.json()) as { tools: Record<string, unknown>[] };
		expect(body.tools).toEqual([
			{
				pluginId: "forms",
				name: "list_submissions",
				mcpName: "forms__list_submissions",
				description: "List form submissions.",
				destructive: false,
				permission: "plugins:read",
			},
			{
				pluginId: "forms",
				name: "delete_submission",
				mcpName: "forms__delete_submission",
				description: "List form submissions.",
				destructive: true,
				permission: "plugins:manage",
			},
		]);
		expect(body.tools.some((tool) => "inputSchema" in tool)).toBe(false);
	});

	test("this plugin's own tools are left out", async () => {
		const response = await handlePluginToolCatalog(ctx(admin), deps(fakePluginToolsPort(catalog)));
		const body = (await response.json()) as { tools: { pluginId: string }[] };
		expect(body.tools.map((tool) => tool.pluginId)).not.toContain(PLUGIN_ID);
	});

	test("an editor gets 403 and no tool list", async () => {
		const port = fakePluginToolsPort(catalog);
		let listed = false;
		const watched: PluginToolsPort = {
			...port,
			list: async () => {
				listed = true;
				return port.list();
			},
		};
		const response = await handlePluginToolCatalog(ctx(editor), deps(watched));
		expect(response.status).toBe(403);
		noStore(response);
		expect(await response.text()).toBe(CATALOG_MESSAGES.forbidden);
		expect(listed).toBe(false);
	});

	test("no user gets 401", async () => {
		const response = await handlePluginToolCatalog(ctx(undefined), deps(null));
		expect(response.status).toBe(401);
	});

	test("a disabled admin gets 403", async () => {
		const response = await handlePluginToolCatalog(
			ctx(makeUser("admin", { disabled: true })),
			deps(fakePluginToolsPort(catalog)),
		);
		expect(response.status).toBe(403);
	});

	test("methods other than GET get 405", async () => {
		const response = await handlePluginToolCatalog(
			ctx(admin, "POST"),
			deps(fakePluginToolsPort(catalog)),
		);
		expect(response.status).toBe(405);
		expect(response.headers.get("Allow")).toBe("GET");
	});

	test("without EmDash's plugin tools the catalog is empty", async () => {
		const response = await handlePluginToolCatalog(ctx(admin), deps(null));
		expect(response.status).toBe(200);
		noStore(response);
		expect(await response.json()).toEqual({ tools: [] });
	});

	test("a failure to list is a fixed 503", async () => {
		const port: PluginToolsPort = {
			list: async () => {
				throw portError("unavailable", "database exploded at row 7");
			},
			call: async () => null,
		};
		const response = await handlePluginToolCatalog(ctx(admin), deps(port));
		expect(response.status).toBe(503);
		expect(await response.text()).toBe(CATALOG_MESSAGES.unavailable);
	});
});
