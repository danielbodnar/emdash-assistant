/**
 * MCP server settings routes: list, add or edit, delete, set the key, and
 * test the connection. All need plugins:manage (checked by the adapter).
 *
 * Responses carry the key's status, never its value. A server whose URL
 * moves to another host loses its saved key, so a key given for one host is
 * never sent to another.
 */
import {
	EXTENSION_LIMITS,
	EXTENSION_ROUTES,
	mcpSecretName,
	portError,
	type ExtensionRouteDeps,
	type ExtensionRoutes,
	type McpServerConfig,
	type McpServerView,
	type McpToolInfo,
	type SecretStatus,
} from "../types.ts";
import {
	closeQuietly,
	connectServer,
	UNREACHABLE_MESSAGE,
	type CreateMcpClient,
} from "./client.ts";
import { sameHost } from "./policy.ts";
import { parseIdInput, parseSecretInput, parseUpsert, type UpsertInput } from "./validate.ts";

const valid = <T>(result: { ok: true; value: T } | { ok: false; message: string }): T => {
	if (!result.ok) throw portError("invalid", result.message);
	return result.value;
};

const notFound = () => portError("not-found", "That MCP server doesn't exist.");

const viewOf = async (
	deps: ExtensionRouteDeps,
	server: McpServerConfig,
): Promise<McpServerView> => ({
	...server,
	secret: await deps.secrets.status(mcpSecretName(server.id)),
});

export { sameHost };

const listViews = async (deps: ExtensionRouteDeps): Promise<McpServerView[]> => {
	const servers = (await deps.config.mcpServers.list()).toSorted((a, b) =>
		a.name.localeCompare(b.name),
	);
	return Promise.all(servers.map((server) => viewOf(deps, server)));
};

const upsert = async (deps: ExtensionRouteDeps, input: UpsertInput): Promise<McpServerView> => {
	const store = deps.config.mcpServers;
	const all = await store.list();
	const existing = input.id === undefined ? null : await store.get(input.id);
	if (input.id !== undefined && !existing) throw notFound();
	if (all.some((server) => server.name === input.name && server.id !== existing?.id)) {
		throw portError("conflict", `Another MCP server is already named ${input.name}.`);
	}
	if (!existing && all.length >= EXTENSION_LIMITS.mcpServers) {
		throw portError("invalid", `There can be at most ${EXTENSION_LIMITS.mcpServers} MCP servers.`);
	}
	const stamp = deps.now().toISOString();
	const record: McpServerConfig = {
		id: existing?.id ?? deps.newId(),
		name: input.name,
		url: input.url,
		transport: input.transport,
		enabled: input.enabled,
		description: input.description,
		authHeader: input.authHeader,
		tools: input.tools,
		bundleId: existing?.bundleId ?? null,
		createdAt: existing?.createdAt ?? stamp,
		updatedAt: stamp,
	};
	// Drop the credential before the new host is stored. If the delete fails,
	// the save never happens, so the old secret can't be sent to the new host.
	if (existing && !sameHost(existing.url, record.url)) {
		await deps.secrets.delete(mcpSecretName(existing.id));
	}
	const saved = await store.put(record);
	return viewOf(deps, saved);
};

const remove = async (deps: ExtensionRouteDeps, id: string): Promise<{ deleted: boolean }> => {
	const deleted = await deps.config.mcpServers.delete(id);
	await deps.secrets.delete(mcpSecretName(id));
	return { deleted };
};

const setSecret = async (
	deps: ExtensionRouteDeps,
	{ id, value }: { id: string; value: string },
): Promise<SecretStatus> => {
	if (!(await deps.config.mcpServers.get(id))) throw notFound();
	const name = mcpSecretName(id);
	if (value === "") {
		await deps.secrets.delete(name);
		return deps.secrets.status(name);
	}
	return deps.secrets.put(name, value);
};

const testServer = async (
	deps: ExtensionRouteDeps,
	id: string,
	createClient: CreateMcpClient | undefined,
): Promise<{ tools: McpToolInfo[] }> => {
	const server = await deps.config.mcpServers.get(id);
	if (!server) throw notFound();
	const secret = server.authHeader ? await deps.secrets.get(mcpSecretName(id)) : null;
	if (server.authHeader && !secret) {
		throw portError("invalid", `Save the key for the ${server.authHeader} header first.`);
	}
	try {
		const { client, tools } = await connectServer(server, secret, {
			fetch: deps.fetch,
			...(createClient ? { createClient } : {}),
		});
		await closeQuietly(client);
		return { tools };
	} catch {
		deps.log.warn("mcp.test-failed", { server: server.name });
		throw portError("unavailable", UNREACHABLE_MESSAGE);
	}
};

/** The routes, with the MCP client factory injectable for tests. */
export const createMcpRoutes = (createClient?: CreateMcpClient): ExtensionRoutes => ({
	[EXTENSION_ROUTES.mcpServers]: {
		methods: ["GET", "POST"],
		handler: async (deps, input, method) =>
			method === "GET" ? listViews(deps) : upsert(deps, valid(parseUpsert(input))),
	},
	[EXTENSION_ROUTES.mcpServersDelete]: {
		methods: ["POST"],
		handler: async (deps, input) => remove(deps, valid(parseIdInput(input)).id),
	},
	[EXTENSION_ROUTES.mcpServersSecret]: {
		methods: ["POST"],
		handler: async (deps, input) => setSecret(deps, valid(parseSecretInput(input))),
	},
	[EXTENSION_ROUTES.mcpServersTest]: {
		methods: ["POST"],
		handler: async (deps, input) => testServer(deps, valid(parseIdInput(input)).id, createClient),
	},
});

export const mcpRoutes: ExtensionRoutes = createMcpRoutes();
