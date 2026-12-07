import { describe, expect, test } from "bun:test";
import { DEFAULTS, resolveOptions } from "./options.ts";

describe("resolveOptions", () => {
	test("fills defaults", () => {
		const o = resolveOptions();
		expect(o.chatPath).toBe(DEFAULTS.chatPath);
		expect(o.minRole).toBe("editor");
		expect(o.maxSteps).toBe(DEFAULTS.maxSteps);
		expect(o.rateLimitBinding).toBeNull();
		expect(o.github).toBeNull();
		expect(o.cloudflare).toEqual({ accountIdEnv: "CF_ACCOUNT_ID", apiTokenEnv: "CF_API_TOKEN" });
	});

	test("splits the GitHub repo", () => {
		const o = resolveOptions({ github: { repo: "acme/site" } });
		expect(o.github).toEqual({
			repo: "acme/site",
			owner: "acme",
			name: "site",
			tokenEnv: "GITHUB_TOKEN",
			baseBranch: null,
		});
	});

	test.each([
		[{ chatPath: "/_emdash/assistant" }, "chatPath"],
		[{ chatPath: "no-slash" }, "chatPath"],
		[{ chatPath: "/trailing/" }, "chatPath"],
		[{ maxSteps: 0 }, "maxSteps"],
		[{ maxBodyBytes: 10 }, "maxBodyBytes"],
		[{ github: { repo: "not a repo" } }, "github.repo"],
		[{ approvalSecretEnv: "lower" }, "approvalSecretEnv"],
	])("rejects %j", (input, field) => {
		expect(() => resolveOptions(input)).toThrow(field);
	});

	test("accepts a custom chat path outside /_emdash/", () => {
		expect(resolveOptions({ chatPath: "/_emdash-assistant/talk" }).chatPath).toBe(
			"/_emdash-assistant/talk",
		);
	});
});
