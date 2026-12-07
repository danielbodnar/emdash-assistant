import { describe, expect, test } from "bun:test";
import {
	isExternal,
	normalizeUrl,
	imageLoadLabel,
	safeImageUrl,
	safeLinkUrl,
	urlTransform,
} from "./link-policy.ts";

const ORIGIN = "https://site.example";

describe("safeLinkUrl", () => {
	test("allows http, https and mailto", () => {
		expect(safeLinkUrl("https://example.org/page")).toBe("https://example.org/page");
		expect(safeLinkUrl("http://example.org/")).toBe("http://example.org/");
		expect(safeLinkUrl("HTTPS://EXAMPLE.ORG")).toBe("HTTPS://EXAMPLE.ORG");
		expect(safeLinkUrl("mailto:editor@example.org")).toBe("mailto:editor@example.org");
	});

	test("allows same-origin relative URLs", () => {
		expect(safeLinkUrl("/_emdash/admin/content/posts")).toBe("/_emdash/admin/content/posts");
		expect(safeLinkUrl("posts/hello")).toBe("posts/hello");
		expect(safeLinkUrl("#user-content-fn-1")).toBe("#user-content-fn-1");
		expect(safeLinkUrl("?page=2")).toBe("?page=2");
	});

	test("refuses javascript, data, vbscript and file", () => {
		expect(safeLinkUrl("javascript:alert(1)")).toBeNull();
		expect(safeLinkUrl("JavaScript:alert(1)")).toBeNull();
		expect(safeLinkUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
		expect(safeLinkUrl("vbscript:msgbox(1)")).toBeNull();
		expect(safeLinkUrl("file:///etc/passwd")).toBeNull();
	});

	test("refuses schemes hidden by whitespace and control characters", () => {
		expect(safeLinkUrl("java\tscript:alert(1)")).toBeNull();
		expect(safeLinkUrl("java\nscript:alert(1)")).toBeNull();
		expect(safeLinkUrl("  \u0001javascript:alert(1)")).toBeNull();
	});

	test("refuses protocol-relative and backslash network paths", () => {
		expect(safeLinkUrl("//evil.example/x")).toBeNull();
		expect(safeLinkUrl("/\\evil.example/x")).toBeNull();
		expect(safeLinkUrl("\\\\evil.example/x")).toBeNull();
	});

	test("refuses empty and malformed URLs", () => {
		expect(safeLinkUrl("")).toBeNull();
		expect(safeLinkUrl("   ")).toBeNull();
		expect(safeLinkUrl("https://")).toBeNull();
	});
});

describe("safeImageUrl", () => {
	test("allows https only", () => {
		expect(safeImageUrl("https://example.org/chart.png")).toBe("https://example.org/chart.png");
		expect(safeImageUrl("http://example.org/chart.png")).toBeNull();
		expect(safeImageUrl("data:image/png;base64,AAAA")).toBeNull();
		expect(safeImageUrl("/media/chart.png")).toBeNull();
		expect(safeImageUrl("//example.org/chart.png")).toBeNull();
		expect(safeImageUrl("javascript:alert(1)")).toBeNull();
	});
});

describe("urlTransform", () => {
	test("href follows link rules, src image rules, others are dropped", () => {
		expect(urlTransform("mailto:a@example.org", "href")).toBe("mailto:a@example.org");
		expect(urlTransform("mailto:a@example.org", "src")).toBeNull();
		expect(urlTransform("https://example.org/a.png", "src")).toBe("https://example.org/a.png");
		expect(urlTransform("https://example.org/", "cite")).toBeNull();
	});
});

describe("isExternal", () => {
	test("other origins are external", () => {
		expect(isExternal("https://example.org/page", ORIGIN)).toBe(true);
		expect(isExternal("http://site.example/page", ORIGIN)).toBe(true);
	});

	test("same origin, relative and mailto stay put", () => {
		expect(isExternal("https://site.example/_emdash/admin", ORIGIN)).toBe(false);
		expect(isExternal("/_emdash/admin", ORIGIN)).toBe(false);
		expect(isExternal("#section", ORIGIN)).toBe(false);
		expect(isExternal("mailto:a@example.org", ORIGIN)).toBe(false);
	});

	test("without an origin, absolute links are external", () => {
		expect(isExternal("https://site.example/", undefined)).toBe(true);
		expect(isExternal("/relative", undefined)).toBe(false);
	});

	test("protocol-relative counts as external", () => {
		expect(isExternal("//example.org", ORIGIN)).toBe(true);
	});
});

describe("normalizeUrl", () => {
	test("drops tabs, newlines and edge controls", () => {
		expect(normalizeUrl(" \thttps://exa\nmple.org \u0000")).toBe("https://example.org");
	});
});

describe("imageLoadLabel", () => {
	test("names the host, and the alt text when there is one", () => {
		expect(imageLoadLabel("https://cdn.example.org/a.png?x=1", "Sales chart")).toBe(
			"Load image from cdn.example.org: Sales chart",
		);
		expect(imageLoadLabel("https://cdn.example.org/a.png", "  ")).toBe(
			"Load image from cdn.example.org",
		);
		expect(imageLoadLabel("not a url", undefined)).toBe("Load image from another site");
	});
});
