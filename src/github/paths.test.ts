import { describe, expect, test } from "bun:test";
import {
	decodeBase64Utf8,
	encodePath,
	isProtectedPath,
	isValidBranchName,
	normalizeRepoPath,
} from "./paths.ts";

describe("normalizeRepoPath", () => {
	test("strips leading ./ and / and trailing /", () => {
		expect(normalizeRepoPath("./src/app.ts")).toBe("src/app.ts");
		expect(normalizeRepoPath("/src/components/")).toBe("src/components");
		expect(normalizeRepoPath("  README.md ")).toBe("README.md");
	});

	test("rejects traversal, .git, empty segments and odd characters", () => {
		for (const bad of [
			"",
			"/",
			"../x",
			"src/../x",
			"src/./x",
			".git/config",
			"a//b",
			"a\\b",
			"a\u0000b",
		]) {
			expect(normalizeRepoPath(bad)).toBeNull();
		}
	});

	test("rejects very long paths", () => {
		expect(normalizeRepoPath("a/".repeat(300))).toBeNull();
	});
});

describe("isProtectedPath", () => {
	test("covers workflow and action files", () => {
		expect(isProtectedPath(".github/workflows/ci.yml")).toBe(true);
		expect(isProtectedPath(".GitHub/Workflows/ci.yml")).toBe(true);
		expect(isProtectedPath(".github/actions/setup/action.yml")).toBe(true);
		expect(isProtectedPath(".github/CODEOWNERS")).toBe(false);
		expect(isProtectedPath("src/workflows/x.ts")).toBe(false);
	});
});

describe("isValidBranchName", () => {
	test("accepts ordinary names", () => {
		expect(isValidBranchName("main")).toBe(true);
		expect(isValidBranchName("assistant/footer-grid-1a2b3c4")).toBe(true);
	});

	test("rejects what git rejects", () => {
		for (const bad of [
			"",
			"a..b",
			"a b",
			"a~1",
			"a^",
			"a:b",
			"a?",
			"a*",
			"a[",
			"a\\b",
			"/a",
			"a/",
			"a.",
			"a.lock",
			"-a",
			"a/.b",
			"a@{1}",
			"a//b",
		]) {
			expect(isValidBranchName(bad)).toBe(false);
		}
	});
});

describe("decodeBase64Utf8", () => {
	test("decodes GitHub's wrapped base64 as UTF-8", () => {
		const text = "footer { gap: 1rem; } /* café */\n";
		const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(text)));
		const wrapped = b64.replace(/(.{20})/g, "$1\n");
		expect(decodeBase64Utf8(wrapped)).toBe(text);
	});

	test("returns null for binary content", () => {
		expect(decodeBase64Utf8(btoa("ÿþ\u0000\u0081"))).toBeNull();
	});
});

describe("encodePath", () => {
	test("encodes segments, keeps slashes", () => {
		expect(encodePath("src/a b/c#d.ts")).toBe("src/a%20b/c%23d.ts");
	});
});
