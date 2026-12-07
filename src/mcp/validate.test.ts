import { describe, expect, test } from "bun:test";
import { parseIdInput, parseSecretInput, parseUpsert } from "./validate.ts";

const base = { name: "docs", url: "https://mcp.example.com/mcp", transport: "http" };

describe("parseUpsert", () => {
	test("accepts a server and fills defaults", () => {
		const result = parseUpsert(base);
		expect(result).toEqual({
			ok: true,
			value: {
				...base,
				transport: "http",
				enabled: false,
				description: "",
				authHeader: null,
				tools: {},
			},
		});
	});

	test("keeps the id when editing", () => {
		const result = parseUpsert({ ...base, id: "srv-1" });
		expect(result.ok && result.value.id).toBe("srv-1");
	});

	test("an empty auth header means none", () => {
		const result = parseUpsert({ ...base, authHeader: "  " });
		expect(result.ok && result.value.authHeader).toBeNull();
	});

	test.each([
		"http://mcp.example.com",
		"https://127.0.0.1/mcp",
		"https://[::1]/mcp",
		"https://localhost/mcp",
		"https://user:pass@mcp.example.com",
		"https://mcp.example.com:8443/mcp",
		"https://intranet/mcp",
		"https://box.internal/mcp",
	])("refuses the unsafe URL %s", (url) => {
		const result = parseUpsert({ ...base, url });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.message.startsWith("URL: ")).toBe(true);
			expect(result.message).not.toContain(url);
		}
	});

	test.each(["stdio", "websocket", ""])("refuses the transport %p", (transport) => {
		const result = parseUpsert({ ...base, transport });
		expect(result).toEqual({ ok: false, message: "Transport: use http or sse" });
	});

	test("refuses a name that isn't a slug", () => {
		const result = parseUpsert({ ...base, name: "My Docs" });
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.message.startsWith("Name: ")).toBe(true);
	});

	test("refuses a name too long for tool names", () => {
		expect(parseUpsert({ ...base, name: "a".repeat(25) }).ok).toBe(false);
	});

	test.each(["Cookie", "host", "Mcp-Session-Id", "X Header", "Bad:Header"])(
		"refuses the auth header %p",
		(authHeader) => {
			const result = parseUpsert({ ...base, authHeader });
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.message.startsWith("Auth header: ")).toBe(true);
		},
	);

	test("drops unknown fields such as a key sent by mistake", () => {
		const result = parseUpsert({ ...base, secret: "sk-should-not-stay" });
		expect(JSON.stringify(result)).not.toContain("sk-should-not-stay");
	});

	test("a missing body names the first field", () => {
		expect(parseUpsert(undefined)).toEqual({
			ok: false,
			message: "Name: missing or not the right type.",
		});
	});
});

describe("parseIdInput", () => {
	test("accepts an id usable in a secret name", () => {
		expect(parseIdInput({ id: "01HXYZ-abc_1" })).toEqual({
			ok: true,
			value: { id: "01HXYZ-abc_1" },
		});
	});

	test("refuses other ids", () => {
		expect(parseIdInput({ id: "../x" }).ok).toBe(false);
		expect(parseIdInput({}).ok).toBe(false);
	});
});

describe("parseSecretInput", () => {
	test("accepts a value, or an empty one to delete", () => {
		expect(parseSecretInput({ id: "srv-1", value: "Bearer abc" }).ok).toBe(true);
		expect(parseSecretInput({ id: "srv-1", value: "" }).ok).toBe(true);
	});

	test("refuses line breaks without echoing the value", () => {
		const result = parseSecretInput({ id: "srv-1", value: "Bearer abc\r\nX-Evil: 1" });
		expect(result).toEqual({
			ok: false,
			message: "Key: it can't contain line breaks or control characters.",
		});
	});

	test("refuses a value that's too long without echoing it", () => {
		const value = `sk-${"q".repeat(5_000)}`;
		const result = parseSecretInput({ id: "srv-1", value });
		expect(result).toEqual({ ok: false, message: "Key: it's too long." });
	});
});
