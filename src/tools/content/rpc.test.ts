import { describe, expect, test } from "bun:test";
import { isPortError, type PortErrorCode } from "../../types.ts";
import {
	portCodeFor,
	readRpcResponse,
	toolCallBody,
	toolErrorToPortError,
	toolResultData,
} from "./rpc.ts";

const sse = (payload: unknown) => `event: message\ndata: ${JSON.stringify(payload)}\n\n`;

const caught = (run: () => unknown): unknown => {
	try {
		run();
	} catch (error) {
		return error;
	}
	return undefined;
};

describe("toolCallBody", () => {
	test("builds a JSON-RPC tools/call request", () => {
		expect(JSON.parse(toolCallBody(7, "content_get", { id: "x" }))).toEqual({
			jsonrpc: "2.0",
			id: 7,
			method: "tools/call",
			params: { name: "content_get", arguments: { id: "x" } },
		});
	});
});

describe("readRpcResponse", () => {
	test("reads the matching message event from an SSE body", () => {
		const body = `: ping\n\n${sse({ jsonrpc: "2.0", id: 1, result: { ok: 1 } })}${sse({ jsonrpc: "2.0", id: 2, result: { ok: 2 } })}`;
		expect(readRpcResponse(body, 2)?.result).toEqual({ ok: 2 });
	});

	test("reads a plain JSON body", () => {
		expect(readRpcResponse(JSON.stringify({ jsonrpc: "2.0", id: 3, result: {} }), 3)).toBeDefined();
	});

	test("handles CRLF line endings", () => {
		const body = sse({ jsonrpc: "2.0", id: 4, result: { ok: true } }).replace(/\n/g, "\r\n");
		expect(readRpcResponse(body, 4)?.result).toEqual({ ok: true });
	});

	test("returns undefined for a foreign id or garbage", () => {
		expect(readRpcResponse(sse({ jsonrpc: "2.0", id: 9, result: {} }), 1)).toBeUndefined();
		expect(readRpcResponse("not json", 1)).toBeUndefined();
	});
});

describe("portCodeFor", () => {
	const cases: ReadonlyArray<readonly [string, PortErrorCode]> = [
		["INSUFFICIENT_PERMISSIONS", "forbidden"],
		["INSUFFICIENT_SCOPE", "forbidden"],
		["UNAUTHORIZED", "forbidden"],
		["NOT_FOUND", "not-found"],
		["CONFLICT", "conflict"],
		["ENTRY_LOCKED", "conflict"],
		["VALIDATION_ERROR", "invalid"],
		["INVALID_CURSOR", "invalid"],
		["INTERNAL_ERROR", "unavailable"],
		["SEARCH_ERROR", "unavailable"],
	];
	for (const [code, expected] of cases) {
		test(`${code} → ${expected}`, () => {
			expect(portCodeFor(code)).toBe(expected);
		});
	}
});

describe("toolErrorToPortError", () => {
	test("keeps EmDash's message for request errors", () => {
		const error = toolErrorToPortError("[NOT_FOUND] Content item not found: abc", "content_get");
		expect(error).toMatchObject({ code: "not-found", message: "Content item not found: abc" });
	});

	test("hides the message of internal errors", () => {
		const error = toolErrorToPortError(
			"[INTERNAL_ERROR] SQLITE_ERROR near table x",
			"content_list",
		);
		expect(error.code).toBe("unavailable");
		expect(error.message).not.toContain("SQLITE");
	});

	test("maps SDK input validation errors to invalid", () => {
		expect(toolErrorToPortError("MCP error -32602: Input validation error: ...", "x").code).toBe(
			"invalid",
		);
	});

	test("caps long messages", () => {
		const error = toolErrorToPortError(`[CONFLICT] ${"x".repeat(2000)}`, "content_update");
		expect(error.message.length).toBeLessThanOrEqual(300);
	});
});

describe("toolResultData", () => {
	test("parses the JSON text of a successful result", () => {
		const response = {
			jsonrpc: "2.0" as const,
			id: 1,
			result: { content: [{ type: "text", text: '{"items":[1]}' }] },
		};
		expect(toolResultData(response, "content_list")).toEqual({ items: [1] });
	});

	test("prefers structuredContent", () => {
		const response = {
			jsonrpc: "2.0" as const,
			id: 1,
			result: { content: [], structuredContent: { a: 1 } },
		};
		expect(toolResultData(response, "x")).toEqual({ a: 1 });
	});

	test("throws a PortError for a tool error", () => {
		const response = {
			jsonrpc: "2.0" as const,
			id: 1,
			result: {
				isError: true,
				content: [{ type: "text", text: "[INSUFFICIENT_PERMISSIONS] Insufficient permissions" }],
			},
		};
		const error = caught(() => toolResultData(response, "content_publish"));
		expect(isPortError(error) && error.code).toBe("forbidden");
	});

	test("throws for a JSON-RPC error and for no response", () => {
		const rpcError = { jsonrpc: "2.0" as const, id: 1, error: { code: -32603, message: "boom" } };
		const failure = caught(() => toolResultData(rpcError, "x"));
		expect(isPortError(failure) && failure.code).toBe("unavailable");
		expect(isPortError(failure) && failure.message).not.toContain("boom");
		const missing = caught(() => toolResultData(undefined, "x"));
		expect(isPortError(missing) && missing.code).toBe("unavailable");
	});
});
