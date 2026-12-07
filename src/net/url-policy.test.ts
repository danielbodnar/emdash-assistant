import { describe, expect, test } from "bun:test";
import { checkPublicUrl, isIpLiteral, isLocalHostname } from "./url-policy.ts";

const reason = (url: string, schemes?: readonly ("http:" | "https:")[]) => {
	const result = checkPublicUrl(url, schemes ? { schemes } : {});
	return result.ok ? "ok" : result.reason;
};

describe("checkPublicUrl", () => {
	test("accepts a public https URL", () => {
		const result = checkPublicUrl("https://mcp.example.com/mcp");
		expect(result.ok).toBe(true);
		if (result.ok) expect(result.url.hostname).toBe("mcp.example.com");
	});

	test("https only by default", () => {
		expect(reason("http://mcp.example.com")).toBe("scheme");
		expect(reason("http://example.com/page", ["http:", "https:"])).toBe("ok");
		expect(reason("ftp://example.com", ["http:", "https:"])).toBe("scheme");
		expect(reason("javascript:alert(1)")).toBe("scheme");
		expect(reason("file:///etc/passwd", ["http:", "https:"])).toBe("scheme");
	});

	test("refuses credentials", () => {
		expect(reason("https://user:pass@mcp.example.com")).toBe("credentials");
		expect(reason("https://user@mcp.example.com")).toBe("credentials");
	});

	test("refuses non-default ports", () => {
		expect(reason("https://example.com:8443/")).toBe("port");
		expect(reason("https://example.com:443/")).toBe("ok");
	});

	test("refuses IP literals in every spelling the URL parser normalises", () => {
		expect(reason("https://127.0.0.1/mcp")).toBe("ip-address");
		expect(reason("https://[::1]/mcp")).toBe("ip-address");
		expect(reason("http://169.254.169.254/latest/meta-data", ["http:"])).toBe("ip-address");
		expect(reason("https://2130706433/")).toBe("ip-address");
		expect(reason("https://0x7f.1/")).toBe("ip-address");
		expect(reason("https://[::ffff:10.0.0.1]/")).toBe("ip-address");
	});

	test("refuses local names", () => {
		expect(reason("https://localhost/mcp")).toBe("local-host");
		expect(reason("https://LOCALHOST./mcp")).toBe("local-host");
		expect(reason("https://api.localhost/")).toBe("local-host");
		expect(reason("https://printer.local/")).toBe("local-host");
		expect(reason("https://db.internal/")).toBe("local-host");
		expect(reason("https://router.home.arpa/")).toBe("local-host");
		expect(reason("https://intranet/")).toBe("local-host");
	});

	test("refuses what doesn't parse", () => {
		expect(reason("not a url")).toBe("invalid");
		expect(reason("")).toBe("invalid");
	});

	test("messages never echo the URL", () => {
		const result = checkPublicUrl("https://secret-token@example.com");
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.message).not.toContain("secret-token");
	});
});

describe("helpers", () => {
	test("isLocalHostname", () => {
		expect(isLocalHostname("example.com")).toBe(false);
		expect(isLocalHostname("localhost")).toBe(true);
	});

	test("isIpLiteral", () => {
		expect(isIpLiteral("10.0.0.1")).toBe(true);
		expect(isIpLiteral("[fe80::1]")).toBe(true);
		expect(isIpLiteral("example.com")).toBe(false);
	});
});
