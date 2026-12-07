/**
 * Validates the MCP routes' request bodies.
 *
 * Pure. Messages name the field that failed and never repeat what was sent,
 * so a key pasted into the wrong field doesn't come back in an error.
 */
import { z } from "zod";
import {
	MCP_TRANSPORTS,
	authHeaderNameSchema,
	mcpServerNameSchema,
	mcpToolPolicySchema,
	publicHttpsUrlSchema,
	secretValueSchema,
	type McpToolPolicy,
	type McpTransport,
} from "../types.ts";

/** Server ids are used in secret names (`mcp.<id>`), so they follow its pattern. */
export const serverIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Policies kept per server; a server lists at most this many tools to choose from. */
export const TOOL_POLICIES_MAX = 256;

/** The shared header rule, after trimming; blank means no auth. */
const authHeaderSchema = z.preprocess((value) => {
	if (typeof value !== "string") return value;
	const trimmed = value.trim();
	return trimmed === "" ? null : trimmed;
}, authHeaderNameSchema.nullable().default(null));

export const upsertInputSchema = z.object({
	id: serverIdSchema.optional(),
	name: mcpServerNameSchema,
	url: publicHttpsUrlSchema,
	transport: z.enum(MCP_TRANSPORTS, "use http or sse"),
	enabled: z.boolean().default(false),
	description: z.string().trim().max(500).default(""),
	authHeader: authHeaderSchema,
	tools: z
		.record(z.string().min(1).max(128), mcpToolPolicySchema)
		.default({})
		.refine((tools) => Object.keys(tools).length <= TOOL_POLICIES_MAX, "too many tools"),
});

export interface UpsertInput {
	id?: string;
	name: string;
	url: string;
	transport: McpTransport;
	enabled: boolean;
	description: string;
	authHeader: string | null;
	tools: Record<string, McpToolPolicy>;
}

const idInputSchema = z.object({ id: serverIdSchema });

/** Pure: C0 controls and DEL, which can split or corrupt a header. */
const isControlCharacter = (char: string): boolean => {
	const code = char.charCodeAt(0);
	return code < 0x20 || code === 0x7f;
};

const secretInputSchema = z.object({
	id: serverIdSchema,
	value: secretValueSchema.refine(
		(value) => ![...value].some(isControlCharacter),
		"it can't contain line breaks or control characters",
	),
});

export type Validated<T> = { ok: true; value: T } | { ok: false; message: string };

const FIELD_LABELS: Readonly<Record<string, string>> = {
	id: "Server",
	name: "Name",
	url: "URL",
	transport: "Transport",
	enabled: "Enabled",
	description: "Description",
	authHeader: "Auth header",
	tools: "Tools",
	value: "Key",
};

/** Pure: "Field: what's wrong", from the first issue. Never includes the input. */
export const issueMessage = (error: z.ZodError): string => {
	const issue = error.issues[0];
	if (!issue) return "The request isn't valid.";
	const field = typeof issue.path[0] === "string" ? issue.path[0] : "";
	const label = FIELD_LABELS[field] ?? "Request";
	if (field === "value") {
		return issue.code === "too_big"
			? "Key: it's too long."
			: "Key: it can't contain line breaks or control characters.";
	}
	if (issue.code === "invalid_type") return `${label}: missing or not the right type.`;
	return `${label}: ${issue.message}`;
};

const validate = <T>(schema: z.ZodType<T>, input: unknown): Validated<T> => {
	const parsed = schema.safeParse(input ?? {});
	return parsed.success
		? { ok: true, value: parsed.data }
		: { ok: false, message: issueMessage(parsed.error) };
};

/** Pure: the body of an upsert. Unknown fields are dropped. */
export const parseUpsert = (input: unknown): Validated<UpsertInput> => {
	const result = validate(upsertInputSchema, input);
	if (!result.ok) return result;
	const { id, ...rest } = result.value;
	return { ok: true, value: id === undefined ? rest : { id, ...rest } };
};

/** Pure: `{ id }`, for delete and test. */
export const parseIdInput = (input: unknown): Validated<{ id: string }> =>
	validate(idInputSchema, input);

/** Pure: `{ id, value }`, for the key. An empty value deletes it. */
export const parseSecretInput = (input: unknown): Validated<{ id: string; value: string }> =>
	validate(secretInputSchema, input);
