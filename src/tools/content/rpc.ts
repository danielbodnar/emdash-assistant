/**
 * JSON-RPC over EmDash's MCP handler: building a tools/call request body,
 * reading the SSE reply, and turning tool errors into PortErrors.
 *
 * Pure. The transport that sends the request lives in mcp-port.ts.
 */
import { portError, type PortError, type PortErrorCode } from "../../types.ts";

/** Headers EmDash's Streamable HTTP transport requires on a POST. */
export const MCP_REQUEST_HEADERS = {
	accept: "application/json, text/event-stream",
	"content-type": "application/json",
} as const;

/** Cap on error text passed through from EmDash. */
const MAX_ERROR_MESSAGE = 300;

export const toolCallBody = (id: number, name: string, args: Record<string, unknown>): string =>
	JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });

interface JsonRpcResponse {
	jsonrpc: "2.0";
	id: number | string | null;
	result?: unknown;
	error?: { code: number; message: string };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const isJsonRpcResponse = (value: unknown): value is JsonRpcResponse =>
	isRecord(value) && value.jsonrpc === "2.0" && ("result" in value || "error" in value);

const parseJson = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

/**
 * Finds the JSON-RPC response in a reply body, which is either a plain JSON
 * object or an SSE stream of `message` events. Returns the response whose id
 * matches, or undefined.
 */
export const readRpcResponse = (body: string, id: number): JsonRpcResponse | undefined => {
	const direct = parseJson(body.trim());
	if (isJsonRpcResponse(direct)) return direct.id === id || direct.id === null ? direct : undefined;

	const events = body.replace(/\r\n/g, "\n").split("\n\n");
	for (const event of events) {
		const lines = event.split("\n");
		const name =
			lines
				.find((line) => line.startsWith("event:"))
				?.slice(6)
				.trim() ?? "message";
		if (name !== "message") continue;
		const data = lines
			.filter((line) => line.startsWith("data:"))
			.map((line) => line.slice(5).replace(/^ /, ""))
			.join("\n");
		const parsed = parseJson(data);
		if (isJsonRpcResponse(parsed) && (parsed.id === id || parsed.id === null)) return parsed;
	}
	return undefined;
};

/** EmDash error codes (the `[CODE]` prefix of a tool error) to port codes. */
export const portCodeFor = (emdashCode: string): PortErrorCode => {
	if (
		emdashCode === "UNAUTHORIZED" ||
		emdashCode === "FORBIDDEN" ||
		emdashCode.startsWith("INSUFFICIENT_")
	)
		return "forbidden";
	if (emdashCode === "NOT_FOUND" || emdashCode.endsWith("_NOT_FOUND")) return "not-found";
	if (
		emdashCode === "CONFLICT" ||
		emdashCode === "ENTRY_LOCKED" ||
		emdashCode.endsWith("_CONFLICT")
	)
		return "conflict";
	if (
		emdashCode === "VALIDATION_ERROR" ||
		emdashCode === "INVALID_INPUT" ||
		emdashCode.startsWith("INVALID_") ||
		emdashCode.endsWith("_INVALID")
	)
		return "invalid";
	return "unavailable";
};

const shorten = (text: string): string =>
	text.length > MAX_ERROR_MESSAGE ? `${text.slice(0, MAX_ERROR_MESSAGE - 1)}…` : text;

/**
 * Messages from EmDash are shown only for codes that describe the caller's
 * request. Anything else (internal errors, database failures) gets a fixed
 * message so storage details never reach the model.
 */
const safeMessage = (code: PortErrorCode, emdashMessage: string, toolName: string): string => {
	if (code === "unavailable") return `EmDash couldn't complete ${toolName}. Try again later.`;
	return shorten(emdashMessage.trim() || `${toolName} failed`);
};

const TOOL_ERROR_PREFIX = /^\[([A-Z0-9_]+)\]\s*([\s\S]*)$/;
const SDK_VALIDATION = /^MCP error -32602/;

/** Error text of a failed tool result: `[CODE] message`, or SDK text. */
export const toolErrorToPortError = (text: string, toolName: string): PortError => {
	const match = TOOL_ERROR_PREFIX.exec(text.trim());
	if (match) {
		const code = portCodeFor(match[1] ?? "");
		return portError(code, safeMessage(code, match[2] ?? "", toolName));
	}
	if (SDK_VALIDATION.test(text)) return portError("invalid", `Invalid arguments for ${toolName}.`);
	return portError("unavailable", safeMessage("unavailable", "", toolName));
};

const firstText = (result: Record<string, unknown>): string => {
	const content = Array.isArray(result.content) ? result.content : [];
	const block = content.find(
		(item): item is { type: "text"; text: string } =>
			isRecord(item) && item.type === "text" && typeof item.text === "string",
	);
	return block?.text ?? "";
};

/**
 * Unwraps a tools/call response into the tool's JSON data. Throws a PortError
 * for a JSON-RPC error, a tool error (`isError`) or an unreadable result.
 */
export const toolResultData = (
	response: JsonRpcResponse | undefined,
	toolName: string,
): unknown => {
	if (!response) throw portError("unavailable", `No reply from EmDash for ${toolName}.`);
	if (response.error) {
		const code: PortErrorCode = response.error.code === -32602 ? "invalid" : "unavailable";
		throw portError(code, safeMessage(code, `Invalid arguments for ${toolName}.`, toolName));
	}
	const result = response.result;
	if (!isRecord(result)) throw portError("unavailable", safeMessage("unavailable", "", toolName));
	if (isRecord(result.structuredContent) && result.isError !== true)
		return result.structuredContent;
	const text = firstText(result);
	if (result.isError === true) throw toolErrorToPortError(text, toolName);
	const data = parseJson(text);
	if (data === undefined) throw portError("unavailable", safeMessage("unavailable", "", toolName));
	return data;
};
