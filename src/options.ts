/**
 * Validates package options and fills defaults. Runs at config time, so a bad
 * option fails the build instead of a request.
 */
import { z } from "zod";
import {
	DEFAULT_CHAT_PATH,
	ROLE_NAMES,
	type AssistantOptions,
	type ResolvedAssistantOptions,
} from "./types.ts";

export const DEFAULTS = {
	chatPath: DEFAULT_CHAT_PATH,
	minRole: "editor",
	maxBodyBytes: 256 * 1024,
	maxSteps: 8,
	aiBinding: "AI",
	accountIdEnv: "CF_ACCOUNT_ID",
	apiTokenEnv: "CF_API_TOKEN",
	githubTokenEnv: "GITHUB_TOKEN",
	approvalSecretEnv: "ASSISTANT_APPROVAL_SECRET",
} as const;

const envName = z.string().regex(/^[A-Z_][A-Z0-9_]*$/, "an environment variable name");
const bindingName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "a binding name");

const chatPath = z
	.string()
	.regex(/^\/[A-Za-z0-9._~\-/]*[^/]$/, "a path starting with / and not ending with /")
	.refine((p) => !p.startsWith("/_emdash/"), "outside /_emdash/, which EmDash's own routes own");

const optionsSchema = z.object({
	chatPath: chatPath.default(DEFAULTS.chatPath),
	minRole: z.enum(ROLE_NAMES).default(DEFAULTS.minRole),
	maxBodyBytes: z
		.number()
		.int()
		.min(1024)
		.max(4 * 1024 * 1024)
		.default(DEFAULTS.maxBodyBytes),
	maxSteps: z.number().int().min(1).max(32).default(DEFAULTS.maxSteps),
	rateLimitBinding: bindingName.optional(),
	aiBinding: bindingName.default(DEFAULTS.aiBinding),
	cloudflare: z
		.object({
			accountIdEnv: envName.default(DEFAULTS.accountIdEnv),
			apiTokenEnv: envName.default(DEFAULTS.apiTokenEnv),
		})
		.default({ accountIdEnv: DEFAULTS.accountIdEnv, apiTokenEnv: DEFAULTS.apiTokenEnv }),
	github: z
		.object({
			repo: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/, '"owner/name"'),
			tokenEnv: envName.default(DEFAULTS.githubTokenEnv),
			baseBranch: z.string().min(1).optional(),
		})
		.optional(),
	approvalSecretEnv: envName.default(DEFAULTS.approvalSecretEnv),
});

export const resolveOptions = (input: AssistantOptions = {}): ResolvedAssistantOptions => {
	const parsed = optionsSchema.safeParse(input);
	if (!parsed.success) {
		const detail = parsed.error.issues.map((i) => `${i.path.join(".") || "options"}: ${i.message}`);
		throw new Error(`emdash-assistant: invalid options\n${detail.join("\n")}`);
	}
	const o = parsed.data;
	const [owner = "", name = ""] = o.github?.repo.split("/") ?? [];
	return {
		chatPath: o.chatPath,
		minRole: o.minRole,
		maxBodyBytes: o.maxBodyBytes,
		maxSteps: o.maxSteps,
		rateLimitBinding: o.rateLimitBinding ?? null,
		aiBinding: o.aiBinding,
		cloudflare: o.cloudflare,
		github: o.github
			? {
					repo: o.github.repo,
					owner,
					name,
					tokenEnv: o.github.tokenEnv,
					baseBranch: o.github.baseBranch ?? null,
				}
			: null,
		approvalSecretEnv: o.approvalSecretEnv,
	};
};
