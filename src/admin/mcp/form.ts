/**
 * Pure helpers for the MCP servers section: the edit form's state, its field
 * errors, the body it saves, the tool allowlist rows, and the schemas that
 * check the routes' answers.
 */
import { z } from "zod";
import { upsertInputSchema } from "../../mcp/validate.ts";
import {
	MCP_TRANSPORTS,
	mcpServerConfigSchema,
	type McpServerView,
	type McpToolInfo,
	type McpToolPolicy,
	type McpTransport,
	type SecretStatus,
} from "../../types.ts";

export const secretStatusSchema = z.object({
	set: z.boolean(),
	updatedAt: z.string().nullable(),
});

export const mcpServerViewSchema = mcpServerConfigSchema.extend({
	secret: secretStatusSchema,
});

export const mcpServerListSchema = z.array(mcpServerViewSchema);

export const mcpToolInfoSchema = z.object({
	name: z.string(),
	description: z.string(),
	readOnlyHint: z.boolean(),
});

export const mcpTestResultSchema = z.object({ tools: z.array(mcpToolInfoSchema) });

export const mcpDeleteResultSchema = z.object({ deleted: z.boolean() });

export const TRANSPORT_OPTIONS: readonly { value: McpTransport; label: string }[] =
	MCP_TRANSPORTS.map((value) => ({
		value,
		label: value === "http" ? "Streamable HTTP" : "Server-sent events (SSE)",
	}));

export interface McpForm {
	/** Null for a server that isn't saved yet. */
	id: string | null;
	name: string;
	url: string;
	transport: McpTransport;
	enabled: boolean;
	description: string;
	/** Empty: the server needs no key. */
	authHeader: string;
	tools: Record<string, McpToolPolicy>;
}

export type McpFormField = "name" | "url" | "transport" | "description" | "authHeader";

export type McpFormErrors = Partial<Record<McpFormField, string>>;

/** Pure: a new server's form. */
export const emptyMcpForm = (): McpForm => ({
	id: null,
	name: "",
	url: "",
	transport: "http",
	enabled: false,
	description: "",
	authHeader: "",
	tools: {},
});

/** Pure: the form for a saved server. */
export const formFromServer = (server: McpServerView): McpForm => ({
	id: server.id,
	name: server.name,
	url: server.url,
	transport: server.transport,
	enabled: server.enabled,
	description: server.description,
	authHeader: server.authHeader ?? "",
	tools: { ...server.tools },
});

/** Pure: the upsert route's body. */
export const upsertBody = (form: McpForm): Record<string, unknown> => ({
	...(form.id === null ? {} : { id: form.id }),
	name: form.name.trim(),
	url: form.url.trim(),
	transport: form.transport,
	enabled: form.enabled,
	description: form.description.trim(),
	authHeader: form.authHeader.trim() === "" ? null : form.authHeader.trim(),
	tools: form.tools,
});

const FIELDS: readonly McpFormField[] = ["name", "url", "transport", "description", "authHeader"];

const isField = (value: unknown): value is McpFormField =>
	typeof value === "string" && (FIELDS as readonly string[]).includes(value);

const fieldMessage = (field: McpFormField, issue: z.core.$ZodIssue, form: McpForm): string => {
	if (field === "name" && form.name.trim() === "") return "Enter a name.";
	if (field === "url" && form.url.trim() === "") return "Enter the server's URL.";
	if (issue.code === "too_big") return `Use at most ${String(issue.maximum)} characters.`;
	return `${issue.message.charAt(0).toUpperCase()}${issue.message.slice(1)}${issue.message.endsWith(".") ? "" : "."}`;
};

/** Pure: the form's field errors, from the same rules the route applies. */
export const formErrors = (form: McpForm): McpFormErrors => {
	const parsed = upsertInputSchema.safeParse(upsertBody(form));
	if (parsed.success) return {};
	const errors: McpFormErrors = {};
	for (const issue of parsed.error.issues) {
		const field = issue.path[0];
		if (isField(field) && errors[field] === undefined) {
			errors[field] = fieldMessage(field, issue, form);
		}
	}
	return errors;
};

/** Pure: the first field with an error, for focus. */
export const firstErrorField = (errors: McpFormErrors): McpFormField | null =>
	FIELDS.find((field) => errors[field] !== undefined) ?? null;

export interface ToolRow {
	name: string;
	description: string;
	/** The server's own hint, shown but not trusted. */
	readOnlyHint: boolean;
	allowed: boolean;
	readOnly: boolean;
	/** Whether the last test listed it. Unknown (true) before a test. */
	listed: boolean;
}

/**
 * Pure: rows for the allowlist. Listed tools first in the server's order,
 * then tools with a saved choice that the server no longer lists, then the
 * names in `keep`: tools shown earlier in this edit that have since been
 * unticked. Keeping their rows means unticking a tool doesn't remove the
 * checkbox that has focus.
 */
export const toolRows = (
	listed: readonly McpToolInfo[] | null,
	tools: Readonly<Record<string, McpToolPolicy>>,
	keep: readonly string[] = [],
): ToolRow[] => {
	const policy = (name: string) => (Object.hasOwn(tools, name) ? tools[name] : undefined);
	const fromList = (listed ?? []).map((tool) => ({
		...tool,
		allowed: policy(tool.name)?.allowed ?? false,
		readOnly: policy(tool.name)?.readOnly ?? false,
		listed: true,
	}));
	const names = new Set(fromList.map((row) => row.name));
	const unlisted = [...new Set([...Object.keys(tools), ...keep])].filter(
		(name) => !names.has(name),
	);
	const saved = unlisted.map((name) => ({
		name,
		description: "",
		readOnlyHint: false,
		allowed: policy(name)?.allowed ?? false,
		readOnly: policy(name)?.readOnly ?? false,
		listed: listed === null,
	}));
	return [...fromList, ...saved];
};

/**
 * Pure: the tools map with one tool's choice changed. A tool that isn't
 * allowed is never marked read-only, and a tool with neither is removed.
 */
export const setToolPolicy = (
	tools: Readonly<Record<string, McpToolPolicy>>,
	name: string,
	change: Partial<McpToolPolicy>,
): Record<string, McpToolPolicy> => {
	const current = (Object.hasOwn(tools, name) ? tools[name] : undefined) ?? {
		allowed: false,
		readOnly: false,
	};
	const allowed = change.allowed ?? current.allowed;
	const next = { allowed, readOnly: allowed && (change.readOnly ?? current.readOnly) };
	const rest = Object.fromEntries(Object.entries(tools).filter(([key]) => key !== name));
	return next.allowed ? { ...rest, [name]: next } : rest;
};

/** Pure: how many tools the admin allowed. */
export const allowedCount = (tools: Readonly<Record<string, McpToolPolicy>>): number =>
	Object.values(tools).filter((policy) => policy.allowed).length;

/** Pure: a card's one-line summary. */
export const serverSummary = (server: Pick<McpServerView, "transport" | "tools">): string => {
	const count = allowedCount(server.tools);
	const transport = server.transport === "http" ? "HTTP" : "SSE";
	return `${transport} · ${count === 1 ? "1 tool allowed" : `${count} tools allowed`}`;
};

/** Pure: the card's key line. Null when the server needs no key. */
export const keyLine = (
	server: Pick<McpServerView, "authHeader">,
	secret: SecretStatus,
): string | null => {
	if (server.authHeader === null) return null;
	return secret.set ? `${server.authHeader}: key set` : `${server.authHeader}: no key set`;
};
