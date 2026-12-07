import { describe, expect, test } from "bun:test";
import {
	DEFAULT_CODE_PATHS,
	deniedReason,
	matchesAny,
	patternRegExp,
	writablePath,
} from "./path-policy.ts";

describe("patternRegExp", () => {
	test("* stays in one segment, ** crosses segments", () => {
		expect(patternRegExp("src/*.ts").test("src/a.ts")).toBe(true);
		expect(patternRegExp("src/*.ts").test("src/x/a.ts")).toBe(false);
		expect(patternRegExp("src/**").test("src/x/y/a.ts")).toBe(true);
		expect(patternRegExp("src/**").test("srcx/a.ts")).toBe(false);
		expect(patternRegExp("**/*.md").test("README.md")).toBe(true);
		expect(patternRegExp("**/*.md").test("docs/a/b.md")).toBe(true);
	});

	test("other characters are literal", () => {
		expect(patternRegExp("a.b").test("axb")).toBe(false);
		expect(patternRegExp("a+(b)").test("a+(b)")).toBe(true);
	});
});

describe("deniedReason", () => {
	test.each([
		"package.json",
		"apps/site/package.json",
		"bun.lock",
		"yarn.lock",
		"src/deep/Cargo.lock",
		"wrangler.jsonc",
		"wrangler.json",
		"wrangler.toml",
		"astro.config.mjs",
		"Astro.Config.ts",
		"AGENTS.md",
		"src/CLAUDE.md",
		".claude/settings.json",
		"src/.claude/commands/x.md",
		".agents/skills/a/SKILL.md",
		".github/workflows/ci.yml",
		".github/CODEOWNERS",
		".GitHub/Workflows/ci.yml",
		".mcp.json",
		".cursor/mcp.json",
		".vscode/settings.json",
		"scripts/deploy.sh",
		".env",
		".npmrc",
		".gitignore",
		".husky/pre-commit",
		".devcontainer/devcontainer.json",
		"bunfig.toml",
		"apps/site/.npmrc",
		"vite.config.ts",
		"apps/site/svelte.config.js",
		"tsconfig.json",
		"apps/site/tsconfig.build.json",
		"Dockerfile",
		"Makefile",
		"justfile",
		"apps/site/.env.production",
	])("%s is denied", (path) => {
		expect(deniedReason(path)).not.toBeNull();
	});

	test.each([
		"src/pages/index.astro",
		"seed/seed.json",
		"public/robots.txt",
		"src/scripts/x.ts",
		"src/.well-known/x",
	])("%s is allowed by the denylist", (path) => {
		expect(deniedReason(path)).toBeNull();
	});
});

describe("writablePath", () => {
	test("the defaults allow src, seed and public only", () => {
		expect(writablePath("src/a.ts", DEFAULT_CODE_PATHS)).toEqual({ ok: true });
		expect(writablePath("seed/seed.json", DEFAULT_CODE_PATHS)).toEqual({ ok: true });
		expect(writablePath("public/favicon.svg", DEFAULT_CODE_PATHS)).toEqual({ ok: true });
		const outside = writablePath("README.md", DEFAULT_CODE_PATHS);
		expect(outside.ok).toBe(false);
		expect(!outside.ok && outside.reason).toContain("src/**, seed/**, public/**");
	});

	test("the denylist wins over the allowlist", () => {
		for (const path of ["package.json", ".github/workflows/ci.yml", "scripts/x.sh", ".env"]) {
			expect(writablePath(path, ["**"]).ok).toBe(false);
		}
		expect(writablePath("src/package.json", ["src/**"]).ok).toBe(false);
	});

	test("an empty allowlist allows nothing", () => {
		expect(writablePath("src/a.ts", []).ok).toBe(false);
		expect(matchesAny("src/a.ts", [])).toBe(false);
	});
});
