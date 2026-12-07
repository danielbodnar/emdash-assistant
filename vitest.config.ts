// Vitest runs the same test files as `bun test`: "bun:test" resolves to Vitest's API.
import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: { alias: { "bun:test": "vitest" } },
	test: { include: ["src/**/*.test.ts", "src/**/*.test.tsx"] },
});
