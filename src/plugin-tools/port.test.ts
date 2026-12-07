/**
 * Contract test: the PluginToolsPort against the installed EmDash MCP handler.
 *
 * Runs EmDash's real route handler, plugin tool registration and permission
 * checks over a migrated in-memory SQLite database. Only the plugin tool list
 * and the plugin route dispatch on locals.emdash are stubs, so the test can
 * see which calls EmDash let through. An EmDash upgrade that moves the route
 * or changes how plugin tools are registered fails here.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Role, type User } from "@emdash-cms/auth";
import { runMigrations } from "emdash/db";
import { createDialect } from "emdash/db/sqlite";
import { Kysely } from "kysely";
import { z } from "zod";
import { PLUGIN_ID, isPortError } from "../types.ts";
import { createPluginToolsPort } from "./port.ts";

type EmDashDb = Parameters<typeof runMigrations>[0];
type EmDashTables = EmDashDb extends Kysely<infer Tables> ? Tables : never;

let db: EmDashDb;

beforeAll(async () => {
	db = new Kysely<EmDashTables>({ dialect: createDialect({ url: ":memory:" }) });
	await runMigrations(db);
});

afterAll(async () => {
	await db.destroy();
});

const user = (role: number, id: string): User => ({
	id,
	email: `${id}@example.test`,
	name: id,
	avatarUrl: null,
	role: role as User["role"],
	emailVerified: true,
	disabled: false,
	data: null,
	createdAt: new Date(0),
	updatedAt: new Date(0),
});

const pluginTool = (pluginId: string, name: string, permission: string, destructive = false) => ({
	pluginId,
	name,
	mcpName: `${pluginId}__${name}`,
	description: `${name} from ${pluginId}`,
	route: name,
	permission,
	destructive,
	inputSchema: z.object({ form: z.string().describe("Form id") }),
});

const enabledTools = [
	pluginTool("forms", "list_submissions", "plugins:read"),
	pluginTool("forms", "delete_submission", "plugins:manage", true),
	pluginTool(PLUGIN_ID, "chat", "plugins:read"),
	pluginTool("broken", "nothing", "not:a-permission"),
];

type Dispatch = { pluginId: string; toolName: string; input: unknown };

const handlers = (dispatched: Dispatch[]) => ({
	db,
	getEnabledPluginMcpTools: async () => enabledTools,
	handlePluginMcpTool: async (
		pluginId: string,
		toolName: string,
		_route: string,
		input: unknown,
	) => {
		dispatched.push({ pluginId, toolName, input });
		return { success: true, data: { items: [{ id: "s1" }] } };
	},
	handlePluginMcpDenied: async () => undefined,
	handleContentList: async () => {
		dispatched.push({ pluginId: "core", toolName: "content_list", input: null });
		return { success: true, data: { items: [] } };
	},
});

const portFor = (who: User | undefined, dispatched: Dispatch[]) =>
	createPluginToolsPort({
		locals: {
			emdash: handlers(dispatched),
			...(who ? { user: who } : {}),
		} as unknown as App.Locals,
		cache: undefined,
		origin: "https://site.example",
	});

const editor = user(Role.EDITOR, "u-editor");
const admin = user(Role.ADMIN, "u-admin");

describe("createPluginToolsPort against emdash 1.7", () => {
	test("null without EmDash's plugin tool list", () => {
		expect(
			createPluginToolsPort({
				locals: { user: admin } as unknown as App.Locals,
				cache: undefined,
				origin: "https://site.example",
			}),
		).toBeNull();
	});

	test("lists other plugins' tools with JSON input schemas", async () => {
		const tools = await portFor(admin, [])!.list();
		expect(tools.map((tool) => tool.mcpName)).toEqual([
			"forms__list_submissions",
			"forms__delete_submission",
		]);
		const [list, remove] = tools;
		expect(list).toMatchObject({
			pluginId: "forms",
			name: "list_submissions",
			description: "list_submissions from forms",
			destructive: false,
			permission: "plugins:read",
		});
		expect(remove?.destructive).toBe(true);
		expect(list?.inputSchema).toMatchObject({
			type: "object",
			properties: { form: { type: "string", description: "Form id" } },
			required: ["form"],
		});
	});

	test("a call runs the plugin tool as the user and returns its data", async () => {
		const dispatched: Dispatch[] = [];
		const data = await portFor(editor, dispatched)!.call("forms__list_submissions", {
			form: "contact",
		});
		expect(data).toEqual({ items: [{ id: "s1" }] });
		expect(dispatched).toEqual([
			{ pluginId: "forms", toolName: "list_submissions", input: { form: "contact" } },
		]);
	});

	test("an editor's call to a plugins:manage tool is refused and the plugin never runs", async () => {
		const dispatched: Dispatch[] = [];
		const failure = await portFor(editor, dispatched)!
			.call("forms__delete_submission", { form: "contact" })
			.catch((error: unknown) => error);
		expect(isPortError(failure) && failure.code).toBe("forbidden");
		expect(isPortError(failure) && failure.message).toContain("plugins:manage");
		expect(dispatched).toEqual([]);
	});

	test("invalid arguments are refused by EmDash", async () => {
		const dispatched: Dispatch[] = [];
		const failure = await portFor(admin, dispatched)!
			.call("forms__list_submissions", { form: 42 })
			.catch((error: unknown) => error);
		expect(isPortError(failure) && failure.code).toBe("invalid");
		expect(dispatched).toEqual([]);
	});

	test("core tools and unknown names can't be called through this port", async () => {
		const dispatched: Dispatch[] = [];
		const port = portFor(admin, dispatched)!;
		for (const name of ["content_list", `${PLUGIN_ID}__chat`, "broken__nothing"]) {
			const failure = await port.call(name, {}).catch((error: unknown) => error);
			expect(isPortError(failure) && failure.code).toBe("not-found");
		}
		expect(dispatched).toEqual([]);
	});

	test("without a signed-in user nothing reaches EmDash", async () => {
		const dispatched: Dispatch[] = [];
		const port = portFor(undefined, dispatched)!;
		const listFailure = await port.list().catch((error: unknown) => error);
		const callFailure = await port
			.call("forms__list_submissions", { form: "x" })
			.catch((error: unknown) => error);
		expect(isPortError(listFailure) && listFailure.code).toBe("forbidden");
		expect(isPortError(callFailure) && callFailure.code).toBe("forbidden");
		expect(dispatched).toEqual([]);
	});

	test("an aborted signal stops the call before it reaches EmDash", async () => {
		const dispatched: Dispatch[] = [];
		const failure = await portFor(admin, dispatched)!
			.call("forms__list_submissions", { form: "x" }, AbortSignal.abort())
			.catch((error: unknown) => error);
		expect(isPortError(failure) && failure.code).toBe("unavailable");
		expect(dispatched).toEqual([]);
	});
});
