import { describe, expect, test } from "bun:test";
import { mermaidThemeFor, resolveAdminTheme, shikiThemeFor } from "./admin-theme.ts";

describe("resolveAdminTheme", () => {
	test("data-mode wins over the system preference", () => {
		expect(resolveAdminTheme("dark", false)).toBe("dark");
		expect(resolveAdminTheme("light", true)).toBe("light");
	});

	test("without a mode, the system preference decides", () => {
		expect(resolveAdminTheme(null, true)).toBe("dark");
		expect(resolveAdminTheme(undefined, false)).toBe("light");
		expect(resolveAdminTheme("auto", true)).toBe("dark");
		expect(resolveAdminTheme("", false)).toBe("light");
	});
});

describe("theme names", () => {
	test("shiki", () => {
		expect(shikiThemeFor("dark")).toBe("github-dark");
		expect(shikiThemeFor("light")).toBe("github-light");
	});

	test("mermaid", () => {
		expect(mermaidThemeFor("dark")).toBe("dark");
		expect(mermaidThemeFor("light")).toBe("default");
	});
});
