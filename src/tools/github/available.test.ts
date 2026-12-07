import { describe, expect, test } from "bun:test";
import type { Permission } from "../../types.ts";
import { codeProposalsEnabled } from "./available.ts";

const github = {
	repo: "acme/site",
	owner: "acme",
	name: "site",
	tokenEnv: "GITHUB_TOKEN",
	baseBranch: null,
};
const admin = (p: Permission) => p === "plugins:manage";
const editor = (_p: Permission) => false;

describe("codeProposalsEnabled", () => {
	test("needs a repo, a token and plugins:manage", () => {
		expect(codeProposalsEnabled({ github, token: "ghp_x", can: admin })).toBe(true);
	});

	test("off without a repo", () => {
		expect(codeProposalsEnabled({ github: null, token: "ghp_x", can: admin })).toBe(false);
	});

	test("off without a token", () => {
		expect(codeProposalsEnabled({ github, token: undefined, can: admin })).toBe(false);
		expect(codeProposalsEnabled({ github, token: null, can: admin })).toBe(false);
		expect(codeProposalsEnabled({ github, token: "  ", can: admin })).toBe(false);
	});

	test("off for a user without plugins:manage", () => {
		expect(codeProposalsEnabled({ github, token: "ghp_x", can: editor })).toBe(false);
	});
});
