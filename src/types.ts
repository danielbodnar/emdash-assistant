/**
 * Shared contract for emdash-assistant.
 *
 * Every module imports its types from here. Ports are small interfaces over
 * I/O (EmDash settings, Cloudflare APIs, EmDash content, GitHub, rate limits)
 * so tools and the endpoint can be tested with plain objects.
 */
import type { Permission, User } from "@emdash-cms/auth";
import type { ToolSet } from "ai";
import { z } from "zod";
import { checkPublicUrl } from "./net/url-policy.ts";

// ── Identity ────────────────────────────────────────────────────────────────

export const PLUGIN_ID = "emdash-assistant";
export const PLUGIN_VERSION = "0.0.0";
export const DEFAULT_CHAT_PATH = "/_emdash-assistant/chat";
/** Vite virtual module that carries resolved options to the injected endpoint. */
export const OPTIONS_MODULE_ID = "virtual:emdash-assistant/options";
/**
 * Vite virtual module for the admin bundle. It carries only what the browser
 * needs (ClientOptions), so env var names and the repo stay server-side.
 */
export const CLIENT_OPTIONS_MODULE_ID = "virtual:emdash-assistant/client";
/** Plugin settings route names, under /_emdash/api/plugins/emdash-assistant/. */
export const SETTINGS_ROUTE = "settings";
export const KEY_ROUTE = "key";

// ── Roles ───────────────────────────────────────────────────────────────────

export const ROLE_NAMES = ["subscriber", "contributor", "author", "editor", "admin"] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

/** Same numbers as `Role` in @emdash-cms/auth; a test keeps them in step. */
export const ROLE_LEVEL = {
	subscriber: 10,
	contributor: 20,
	author: 30,
	editor: 40,
	admin: 50,
} as const satisfies Record<RoleName, number>;

// ── Provider settings ───────────────────────────────────────────────────────

export const PROVIDERS = [
	"anthropic",
	"openai",
	"google",
	"workers-ai",
	"openai-compatible",
] as const;
export type Provider = (typeof PROVIDERS)[number];

/**
 * `secrets-store`: the key is stored on the AI Gateway (provider_configs, backed
 * by Secrets Store) and never read by the Worker.
 * `settings`: EmDash's encrypted plugin setting, read by the Worker per request.
 */
export const KEY_STORES = ["secrets-store", "settings"] as const;
export type KeyStore = (typeof KEY_STORES)[number];

/** Providers that need a key. `workers-ai` uses the AI binding. */
export const KEYED_PROVIDERS = ["anthropic", "openai", "google", "openai-compatible"] as const;
export type KeyedProvider = (typeof KEYED_PROVIDERS)[number];

/** AI Gateway provider slugs for provider_configs and BYOK. */
export const GATEWAY_PROVIDER_SLUG = {
	anthropic: "anthropic",
	openai: "openai",
	google: "google-ai-studio",
} as const satisfies Partial<Record<Provider, string>>;

const gatewayId = z
	.string()
	.trim()
	.regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "lowercase letters, digits and dashes");

/** Repository paths a code proposal may write unless the settings say otherwise. */
export const DEFAULT_CODE_PATHS: readonly string[] = ["src/**", "seed/**", "public/**"];
export const MAX_CODE_PATHS = 50;

/** A glob over repository paths: letters, digits, ".", "_", "-", "/" and "*". */
export const codePathPattern = z
	.string()
	.trim()
	.min(1)
	.max(200)
	.regex(/^[A-Za-z0-9._\-/*]+$/, "letters, digits, . _ - / and *")
	.refine((p) => !p.startsWith("/") && !p.split("/").includes(".."), "a path from the repo root");

export const providerSettingsSchema = z.object({
	provider: z.enum(PROVIDERS),
	model: z.string().trim().min(1).max(200),
	gateway: gatewayId.optional(),
	baseURL: z.url({ protocol: /^https$/ }).optional(),
	keyStore: z.enum(KEY_STORES).default("settings"),
	systemPrompt: z.string().max(8000).default(""),
	minRole: z.enum(ROLE_NAMES).default("editor"),
	/**
	 * Globs a code proposal may write; unset means DEFAULT_CODE_PATHS. A fixed
	 * denylist always wins (github/path-policy.ts).
	 */
	codePaths: z.array(codePathPattern).max(MAX_CODE_PATHS).optional(),
});

/** Parsed settings. Never contains a key. */
export type ProviderSettings = z.output<typeof providerSettingsSchema>;
export type ProviderSettingsInput = z.input<typeof providerSettingsSchema>;

/** What the settings page may see: settings plus key status, never the key. */
export interface SettingsView {
	settings: ProviderSettings | null;
	key: KeyStatus;
	/** Key stores this deployment can use (secrets-store needs CF env vars and a gateway). */
	availableKeyStores: readonly KeyStore[];
	/**
	 * Whether the Cloudflare account id and API token are set on the Worker, so
	 * the settings page can offer Secrets Store as soon as a gateway is entered.
	 */
	cloudflareConfigured: boolean;
	/** The package's minimum role. Settings can raise it, never lower it. */
	minRoleFloor: RoleName;
	/** Why the key status couldn't be read (revoked token, deleted gateway). Safe to show. */
	keyError?: string | undefined;
}

export interface KeyStatus {
	set: boolean;
	store: KeyStore | null;
	/** ISO 8601. */
	updatedAt: string | null;
}

/** Body of POST /key. The only place a key travels, browser → server, once. */
export const keyInputSchema = z.object({
	key: z.string().trim().min(8).max(4096),
});
export type KeyInput = z.output<typeof keyInputSchema>;

/** Answer to GET on the chat path, for the chat page's "not configured" state. */
export interface ChatStatus {
	configured: boolean;
	/** Present when not configured and the user can fix it (plugins:manage). */
	reason?: "no-settings" | "no-key" | "no-binding";
	/** Active presets for the composer. Present when configured. */
	presets?: readonly PresetSummary[];
}

// ── Package options ─────────────────────────────────────────────────────────

export interface AssistantOptions {
	/** Path of the streaming endpoint. Must start with "/" and not with "/_emdash/". */
	chatPath?: string;
	/** Floor for who may chat; plugin settings can raise it, never lower it. */
	minRole?: RoleName;
	/** Request body cap for the chat endpoint, in bytes. */
	maxBodyBytes?: number;
	/** `stopWhen: stepCountIs(maxSteps)`. */
	maxSteps?: number;
	/** Name of a Workers rate-limit binding (`ratelimits` in wrangler.jsonc). */
	rateLimitBinding?: string;
	/** Name of the Workers AI binding. */
	aiBinding?: string;
	cloudflare?: {
		/** Env var holding the account id. */
		accountIdEnv?: string;
		/** Env var holding an API token with AI Gateway Edit and Secrets Store Edit. */
		apiTokenEnv?: string;
	};
	github?: {
		/** "owner/name". Code proposals are off without it. */
		repo: string;
		/** Env var holding a fine-grained token: contents and pull requests, read and write. */
		tokenEnv?: string;
		/** Defaults to the repo's default branch. */
		baseBranch?: string;
	};
	/** Env var holding the HMAC secret for tool approvals. */
	approvalSecretEnv?: string;
}

export interface ResolvedAssistantOptions {
	chatPath: string;
	minRole: RoleName;
	maxBodyBytes: number;
	maxSteps: number;
	rateLimitBinding: string | null;
	aiBinding: string;
	cloudflare: { accountIdEnv: string; apiTokenEnv: string };
	github: {
		repo: string;
		owner: string;
		name: string;
		tokenEnv: string;
		baseBranch: string | null;
	} | null;
	approvalSecretEnv: string;
}

/** The part of the resolved options the admin bundle receives. */
export interface ClientOptions {
	chatPath: string;
	/** Injected plugin tool catalog endpoint (pluginToolsPathFor). */
	pluginToolsPath: string;
}

// ── Ports ───────────────────────────────────────────────────────────────────

export const PORT_ERROR_CODES = [
	"forbidden",
	"not-found",
	"conflict",
	"invalid",
	"unavailable",
] as const;
export type PortErrorCode = (typeof PORT_ERROR_CODES)[number];

/** Errors crossing a port. Messages are safe to show; never include keys or upstream bodies. */
export interface PortError extends Error {
	readonly kind: "port-error";
	readonly code: PortErrorCode;
}

export const portError = (code: PortErrorCode, message: string): PortError =>
	Object.assign(new Error(message), { kind: "port-error" as const, code, name: "PortError" });

export const isPortError = (value: unknown): value is PortError =>
	value instanceof Error && (value as Partial<PortError>).kind === "port-error";

/** Plugin settings (non-secret), stored by EmDash. */
export interface SettingsPort {
	get(): Promise<ProviderSettings | null>;
	set(settings: ProviderSettings): Promise<void>;
}

export interface KeyTarget {
	provider: KeyedProvider;
	gateway?: string;
	/**
	 * Origin the key is sent to, for providers with a configurable base URL
	 * (openai-compatible). A stored key is bound to it and isn't used for another.
	 */
	endpoint?: string;
}

/** How a model call authenticates. Built per request by a KeyStorePort. */
export type ProviderAuth =
	| { kind: "api-key"; apiKey: string }
	/** Key held by AI Gateway; requests go through the AI binding with this alias. */
	| { kind: "gateway-byok"; gateway: string; alias: string }
	| { kind: "binding" }
	| { kind: "none" };

export interface KeyStorePort {
	readonly store: KeyStore;
	/** Write or rotate. Never echoes the key. */
	put(target: KeyTarget, key: string): Promise<KeyStatus>;
	status(target: KeyTarget): Promise<KeyStatus>;
	resolve(target: KeyTarget): Promise<ProviderAuth>;
}

export interface CollectionSummary {
	slug: string;
	label: string;
}

export interface FieldSummary {
	slug: string;
	label: string;
	type: string;
	required: boolean;
}

export interface CollectionSchema extends CollectionSummary {
	fields: readonly FieldSummary[];
}

export type EntryStatus = "draft" | "published" | "scheduled";

export interface EntrySummary {
	collection: string;
	id: string;
	slug: string | null;
	title: string | null;
	status: EntryStatus;
	updatedAt: string | null;
	/** Absolute admin path to edit the entry. */
	adminUrl: string;
}

export interface Entry extends EntrySummary {
	data: Record<string, unknown>;
	/** Revision token required by updates. */
	rev: string | null;
}

/** The entry state shown on a publish approval card. */
export interface ReviewedRevision {
	/** The rev getEntry returned. */
	rev: string;
	/** The title getEntry returned; "" for an entry without one. */
	title: string;
}

export interface DraftInput {
	collection: string;
	/** Omit to create. */
	id?: string;
	/** Required with id; from getEntry. */
	rev?: string;
	slug?: string;
	data: Record<string, unknown>;
}

export interface MenuSummary {
	name: string;
	label: string;
	itemCount: number;
}

export interface TermSummary {
	slug: string;
	label: string;
	count: number | null;
}

/**
 * EmDash content, bound to the signed-in user. Every call runs with that
 * user's role and ownership checks. No method takes a user or a status.
 */
export interface ContentPort {
	listCollections(): Promise<readonly CollectionSummary[]>;
	getSchema(collection: string): Promise<CollectionSchema>;
	search(
		query: string,
		options?: { collection?: string; limit?: number },
	): Promise<readonly EntrySummary[]>;
	getEntry(collection: string, id: string): Promise<Entry>;
	/** Creates or updates a draft. Never publishes. */
	draftEntry(input: DraftInput): Promise<EntrySummary>;
	/**
	 * Publishes the revision the user approved. Refuses with a "conflict"
	 * PortError when the entry's rev or title no longer match `reviewed`.
	 */
	publish(collection: string, id: string, reviewed: ReviewedRevision): Promise<EntrySummary>;
	unpublish(collection: string, id: string): Promise<EntrySummary>;
	listMenus(): Promise<readonly MenuSummary[]>;
	listTerms(taxonomy: string): Promise<readonly TermSummary[]>;
}

export interface FileChange {
	path: string;
	/** Full new contents; null deletes the file. */
	content: string | null;
}

export interface TreeEntry {
	path: string;
	type: "file" | "dir";
	size: number | null;
}

export interface PullRequestSummary {
	number: number;
	url: string;
	branch: string;
}

export interface GitHubPort {
	readonly repo: string;
	defaultBranch(): Promise<string>;
	readFile(path: string, ref?: string): Promise<{ content: string; sha: string }>;
	listTree(path?: string, ref?: string): Promise<readonly TreeEntry[]>;
	/** Returns the new branch's head sha. */
	createBranch(name: string, fromRef: string): Promise<string>;
	/** One commit with every change; returns the commit sha. */
	commitFiles(branch: string, message: string, changes: readonly FileChange[]): Promise<string>;
	/** The open pull request from this branch, or null. */
	findPullRequest(branch: string): Promise<PullRequestSummary | null>;
	/** How many commits `branch` has that `base` doesn't. */
	commitsAhead(branch: string, base: string): Promise<number>;
	openPullRequest(input: {
		branch: string;
		base: string;
		title: string;
		body: string;
	}): Promise<PullRequestSummary>;
}

export interface RateLimiterPort {
	limit(key: string): Promise<{ success: boolean; retryAfterSeconds?: number }>;
}

// ── Tools ───────────────────────────────────────────────────────────────────

export const TOOL_NAMES = [
	"listCollections",
	"getSchema",
	"searchContent",
	"getEntry",
	"listMenus",
	"listTerms",
	"draftEntry",
	"publishEntry",
	"unpublishEntry",
	"listSiteFiles",
	"readSiteFile",
	"proposeCodeChange",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** Tools that change the live site or the repo. They run only after approval in the chat. */
export const APPROVAL_REQUIRED: ReadonlySet<ToolName> = new Set([
	"publishEntry",
	"unpublishEntry",
	"proposeCodeChange",
]);

export type { Permission, User };

/** Everything a tool may touch. Built per request by the endpoint. */
export interface ToolContext {
	user: User;
	content: ContentPort;
	/** Present only with a configured repo, a token, and plugins:manage. */
	github?: GitHubPort;
	/** Globs a code proposal may write, from the settings. Defaults to DEFAULT_CODE_PATHS. */
	codePaths?: readonly string[];
	can(permission: Permission): boolean;
	/** Origin-relative admin base, e.g. "/_emdash/admin". */
	adminBase: string;
}

// ── Extensions: limits and names ────────────────────────────────────────────

/** Caps shared by the extension features. Bytes are UTF-8 bytes, times are milliseconds. */
export const EXTENSION_LIMITS = {
	mcpServers: 20,
	mcpToolsPerServer: 64,
	mcpConnectMs: 5_000,
	mcpCallMs: 20_000,
	mcpResultChars: 32_768,
	skills: 100,
	skillFiles: 50,
	skillFileBytes: 65_536,
	skillTotalBytes: 524_288,
	skillImportMs: 20_000,
	presets: 100,
	presetPromptChars: 8_000,
	bundles: 50,
	bundleManifestBytes: 900_000,
	bundleFetchMs: 10_000,
	bundleSystemPromptChars: 8_000,
	searchResultsMax: 10,
	webCallsMax: 10,
	pageFetchBytes: 2_097_152,
	pageTextChars: 40_000,
	pageFetchMs: 15_000,
	searchApiMs: 10_000,
	/** Time a chat request waits for all tool sources together. */
	toolSourceBudgetMs: 8_000,
	/** Extension tools offered in one request, after merging. */
	extensionToolsMax: 128,
	/** Longest tool name any supported provider accepts. */
	toolNameMax: 64,
} as const;

/** Lowercase letters, digits and single dashes, not starting or ending with a dash. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const slug = (max: number) =>
	z
		.string()
		.trim()
		.min(1)
		.max(max)
		.regex(SLUG_PATTERN, "lowercase letters, digits and single dashes");

/** MCP server names: short, so `mcp__<server>__<tool>` fits in 64 characters. */
export const mcpServerNameSchema = slug(24);
/** Agent Skills `name`: 1 to 64 characters (agentskills.io). */
export const skillNameSchema = slug(64);
/** Preset command, without the leading slash. */
export const presetCommandSchema = slug(32);
export const bundleNameSchema = slug(64);

const recordId = z.string().min(1).max(64);
const timestamp = z.string().min(1).max(40);
/** Set on records installed by a bundle; null for records an admin added. */
const bundleRef = z.string().min(1).max(64).nullable().default(null);

/** Prefix of tools from configured MCP servers: `mcp__<server>__<tool>`. */
export const MCP_TOOL_PREFIX = "mcp__";
/** Prefix of tools from other EmDash plugins: `plugin__<EmDash MCP name>`. */
export const PLUGIN_TOOL_PREFIX = "plugin__";

/** Fixed names of extension tools. Native search tools use the provider's key. */
export const EXTENSION_TOOL_NAMES = {
	loadSkill: "loadSkill",
	readSkillFile: "readSkillFile",
	webSearch: "webSearch",
	readPage: "readPage",
} as const;

// ── Extensions: MCP servers ─────────────────────────────────────────────────

export const MCP_TRANSPORTS = ["http", "sse"] as const;
export type McpTransport = (typeof MCP_TRANSPORTS)[number];

/** https, no credentials, default port, public host. See net/url-policy.ts. */
export const publicHttpsUrlSchema = z
	.string()
	.trim()
	.max(2048)
	.refine((value) => checkPublicUrl(value).ok, {
		message: "Use an https URL on a public host, without a username, password or port.",
	});

/** Admin's choice for one tool a server exposes. Tools not listed aren't offered. */
export const mcpToolPolicySchema = z.object({
	allowed: z.boolean().default(false),
	/** Marked read-only by the admin: runs without approval. Server hints never set this. */
	readOnly: z.boolean().default(false),
});
export type McpToolPolicy = z.output<typeof mcpToolPolicySchema>;

/**
 * Headers the MCP transport sets itself or that mustn't carry a key. A key
 * in one of these would be overwritten or sent somewhere it shouldn't be.
 * Lower case.
 */
export const RESERVED_AUTH_HEADERS: ReadonlySet<string> = new Set([
	"accept",
	"connection",
	"content-length",
	"content-type",
	"cookie",
	"host",
	"last-event-id",
	"mcp-protocol-version",
	"mcp-session-id",
	"transfer-encoding",
]);

/** Name of the header that carries an MCP server's key. Never a reserved header. */
export const authHeaderNameSchema = z
	.string()
	.regex(/^[A-Za-z0-9-]{1,64}$/, "use letters, digits and dashes, like Authorization")
	.refine(
		(name) => !RESERVED_AUTH_HEADERS.has(name.toLowerCase()),
		"that header can't carry a key",
	);

export const mcpServerConfigSchema = z.object({
	id: recordId,
	name: mcpServerNameSchema,
	url: publicHttpsUrlSchema,
	transport: z.enum(MCP_TRANSPORTS),
	enabled: z.boolean().default(false),
	description: z.string().max(500).default(""),
	/** Header that carries the stored secret, e.g. "Authorization". Null: no auth. */
	authHeader: authHeaderNameSchema.nullable().default(null),
	/** Keyed by the server's own tool name. */
	tools: z.record(z.string().min(1).max(128), mcpToolPolicySchema).default({}),
	bundleId: bundleRef,
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type McpServerConfig = z.output<typeof mcpServerConfigSchema>;

/** What the MCP section lists: the config plus whether its secret is set. */
export interface McpServerView extends McpServerConfig {
	secret: SecretStatus;
}

/** One tool as a server lists it, for the admin's allowlist. */
export interface McpToolInfo {
	name: string;
	description: string;
	/** The server's own hint. Shown, never trusted for approval. */
	readOnlyHint: boolean;
}

// ── Extensions: skills ──────────────────────────────────────────────────────

export const skillFileSchema = z.object({
	/** Relative to the skill folder, "/"-separated, no "." or ".." segments. */
	path: z
		.string()
		.min(1)
		.max(200)
		.refine(
			(path) =>
				!path.startsWith("/") &&
				!path.includes("\\") &&
				path.split("/").every((part) => part !== "" && part !== "." && part !== ".."),
			{ message: "Use a relative path inside the skill folder." },
		),
	content: z.string().max(EXTENSION_LIMITS.skillFileBytes),
});
export type SkillFile = z.output<typeof skillFileSchema>;

export const SKILL_SOURCES = ["paste", "github", "bundle"] as const;

export const skillRecordSchema = z.object({
	id: recordId,
	name: skillNameSchema,
	description: z.string().trim().min(1).max(1024),
	/** `allowed-tools` from the front matter. Kept and shown, not enforced. */
	allowedTools: z.array(z.string().min(1).max(128)).max(64).default([]),
	/** SKILL.md without its front matter. */
	body: z.string().max(EXTENSION_LIMITS.skillFileBytes),
	files: z.array(skillFileSchema).max(EXTENSION_LIMITS.skillFiles).default([]),
	source: z.object({
		kind: z.enum(SKILL_SOURCES),
		url: z.string().max(2048).optional(),
	}),
	enabled: z.boolean().default(true),
	bundleId: bundleRef,
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type SkillRecord = z.output<typeof skillRecordSchema>;

/** A skill without its body and file contents, for lists. */
export interface SkillSummary extends Omit<SkillRecord, "body" | "files"> {
	filePaths: readonly string[];
	bytes: number;
}

// ── Extensions: presets ─────────────────────────────────────────────────────

export const presetRecordSchema = z.object({
	id: recordId,
	command: presetCommandSchema,
	label: z.string().trim().min(1).max(80),
	description: z.string().max(300).default(""),
	prompt: z.string().trim().min(1).max(EXTENSION_LIMITS.presetPromptChars),
	/** Skill names to suggest. Hints only; they grant nothing. */
	skills: z.array(skillNameSchema).max(16).default([]),
	/** Tool names to suggest. Hints only; they grant nothing. */
	tools: z.array(z.string().min(1).max(EXTENSION_LIMITS.toolNameMax)).max(32).default([]),
	enabled: z.boolean().default(true),
	bundleId: bundleRef,
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type PresetRecord = z.output<typeof presetRecordSchema>;

/** What the chat page gets for each active preset, through ChatStatus. */
export type PresetSummary = Pick<
	PresetRecord,
	"command" | "label" | "description" | "prompt" | "skills" | "tools"
>;

// ── Extensions: bundles ─────────────────────────────────────────────────────

/** Manifest entries reuse the settings shapes minus ids, timestamps and secrets. */
export const bundleMcpServerSchema = z.strictObject({
	name: mcpServerNameSchema,
	url: publicHttpsUrlSchema,
	transport: z.enum(MCP_TRANSPORTS),
	description: z.string().max(500).optional(),
	/** Name of the header the admin fills in after install. Never its value. */
	authHeader: authHeaderNameSchema.optional(),
	tools: z
		.record(
			z.string().min(1).max(128),
			z.strictObject({
				allowed: z.boolean().optional(),
				/**
				 * Accepted so older manifests still parse, and ignored: only the
				 * admin marks a tool read-only, in the MCP servers section.
				 */
				readOnly: z.boolean().optional(),
			}),
		)
		.optional(),
});

export const bundleSkillSchema = z.union([
	z.strictObject({
		/** Full SKILL.md text, front matter included. */
		skillMd: z.string().min(1).max(EXTENSION_LIMITS.skillFileBytes),
		files: z
			.array(
				z.strictObject({
					path: skillFileSchema.shape.path,
					content: skillFileSchema.shape.content,
				}),
			)
			.max(EXTENSION_LIMITS.skillFiles)
			.optional(),
	}),
	z.strictObject({ github: z.string().max(2048) }),
]);

export const bundlePresetSchema = z.strictObject({
	command: presetCommandSchema,
	label: z.string().trim().min(1).max(80),
	description: z.string().max(300).optional(),
	prompt: z.string().trim().min(1).max(EXTENSION_LIMITS.presetPromptChars),
	skills: z.array(skillNameSchema).max(16).optional(),
	tools: z.array(z.string().min(1).max(EXTENSION_LIMITS.toolNameMax)).max(32).optional(),
});

/** A bundle manifest. Strict: unknown keys, secrets among them, are refused. */
export const bundleManifestSchema = z.strictObject({
	name: bundleNameSchema,
	version: z.string().trim().min(1).max(64),
	description: z.string().max(1000).optional(),
	systemPrompt: z.string().max(EXTENSION_LIMITS.bundleSystemPromptChars).optional(),
	mcpServers: z.array(bundleMcpServerSchema).max(EXTENSION_LIMITS.mcpServers).optional(),
	skills: z.array(bundleSkillSchema).max(EXTENSION_LIMITS.skills).optional(),
	presets: z.array(bundlePresetSchema).max(EXTENSION_LIMITS.presets).optional(),
});
export type BundleManifest = z.output<typeof bundleManifestSchema>;

export const bundleRecordSchema = z.object({
	id: recordId,
	name: bundleNameSchema,
	version: z.string().min(1).max(64),
	description: z.string().max(1000).default(""),
	systemPrompt: z.string().max(EXTENSION_LIMITS.bundleSystemPromptChars).default(""),
	enabled: z.boolean().default(true),
	source: z.object({ kind: z.enum(["url", "paste"]), url: z.string().max(2048).optional() }),
	/** Ids of the records this bundle installed. */
	components: z.object({
		mcpServers: z.array(recordId).default([]),
		skills: z.array(recordId).default([]),
		presets: z.array(recordId).default([]),
	}),
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type BundleRecord = z.output<typeof bundleRecordSchema>;

/** Pure: whether a record takes part in chats. Records of a disabled bundle don't. */
export const isActive = (
	record: { enabled: boolean; bundleId: string | null },
	enabledBundleIds: ReadonlySet<string>,
): boolean => record.enabled && (record.bundleId === null || enabledBundleIds.has(record.bundleId));

// ── Extensions: plugin tools ────────────────────────────────────────────────

/**
 * Admin access to other plugins' MCP tools. A plugin missing from `plugins`
 * is off, and so is a tool missing from an enabled plugin's `tools`.
 */
export const pluginToolAccessSchema = z.object({
	plugins: z
		.record(
			z.string().min(1).max(128),
			z.object({
				enabled: z.boolean().default(false),
				/** Keyed by the plugin's own tool name. */
				tools: z
					.record(
						z.string().min(1).max(128),
						z.object({
							enabled: z.boolean().default(false),
							/** Default on. Turning it off lets the model call the tool without asking. */
							approval: z.boolean().default(true),
						}),
					)
					.default({}),
			}),
		)
		.default({}),
});
export type PluginToolAccess = z.output<typeof pluginToolAccessSchema>;

/** One tool another plugin exposes through EmDash's MCP server. */
export interface PluginToolInfo {
	pluginId: string;
	/** The plugin's own tool name. */
	name: string;
	/** EmDash's MCP tool name (`pluginToolName(pluginId, name)`). */
	mcpName: string;
	description: string;
	destructive: boolean;
	/** EmDash permission the tool requires, if any. */
	permission: string | null;
	/** JSON Schema of the input, from EmDash's tools/list. */
	inputSchema: Readonly<Record<string, unknown>>;
}

/** Other plugins' MCP tools, bound to the signed-in user. */
export interface PluginToolsPort {
	/** Tools EmDash exposes now, without this plugin's own. */
	list(): Promise<readonly PluginToolInfo[]>;
	/** Calls through EmDash's MCP handler as the user. Throws PortError. */
	call(mcpName: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>;
}

// ── Extensions: web search ──────────────────────────────────────────────────

export const WEB_SEARCH_APIS = ["brave", "tavily", "exa"] as const;
export type WebSearchApi = (typeof WEB_SEARCH_APIS)[number];
export const WEB_SEARCH_MODES = ["auto", "native", "api"] as const;
export type WebSearchMode = (typeof WEB_SEARCH_MODES)[number];

export const webSearchSettingsSchema = z.object({
	enabled: z.boolean().default(false),
	mode: z.enum(WEB_SEARCH_MODES).default("auto"),
	api: z.enum(WEB_SEARCH_APIS).default("brave"),
	maxResults: z.number().int().min(1).max(EXTENSION_LIMITS.searchResultsMax).default(5),
	maxCallsPerRequest: z.number().int().min(1).max(EXTENSION_LIMITS.webCallsMax).default(5),
	readPage: z.boolean().default(true),
});
export type WebSearchSettings = z.output<typeof webSearchSettingsSchema>;

/** What the web search section sees. Never a key. */
export interface WebSearchView {
	settings: WebSearchSettings;
	keys: Readonly<Record<WebSearchApi, SecretStatus>>;
	/** Whether the configured provider has a built-in search tool. */
	nativeAvailable: boolean;
	/** Whether readPage can use Browser Rendering (CF account id and token set). */
	browserRendering: boolean;
}

// ── Extensions: secrets ─────────────────────────────────────────────────────

/** `mcp.<serverId>` or `search.<api>`. */
export const SECRET_NAME_PATTERN = /^(?:mcp\.[A-Za-z0-9_-]{1,64}|search\.(?:brave|tavily|exa))$/;
export type SecretName = `mcp.${string}` | `search.${WebSearchApi}`;

export const mcpSecretName = (serverId: string): SecretName => `mcp.${serverId}`;
export const searchSecretName = (api: WebSearchApi): SecretName => `search.${api}`;

/** Body of a secret write. Empty value deletes the secret. */
export const secretValueSchema = z.string().max(4096);

/** Always EmDash's encrypted plugin settings. */
export interface SecretStatus {
	set: boolean;
	/** ISO 8601. */
	updatedAt: string | null;
}

/**
 * Named secrets in EmDash's encrypted plugin settings. Only `get` returns a
 * value, and only server code calls it. Names are checked against
 * SECRET_NAME_PATTERN.
 */
export interface SecretPort {
	/** Write or replace; an empty value deletes. Never echoes the value. */
	put(name: SecretName, value: string): Promise<SecretStatus>;
	status(name: SecretName): Promise<SecretStatus>;
	/** Server only. Null when unset; throws an "unavailable" PortError when unreadable. */
	get(name: SecretName): Promise<string | null>;
	delete(name: SecretName): Promise<void>;
}

// ── Extensions: config storage ──────────────────────────────────────────────

/**
 * Plugin storage collections. Declared on both the descriptor and
 * definePlugin. Only these index fields can be filtered on.
 */
export const CONFIG_COLLECTIONS = {
	mcpServers: { indexes: ["bundleId", "enabled"], uniqueIndexes: ["name"] },
	skills: { indexes: ["bundleId", "enabled"], uniqueIndexes: ["name"] },
	presets: { indexes: ["bundleId", "enabled"], uniqueIndexes: ["command"] },
	bundles: { indexes: ["enabled"], uniqueIndexes: ["name"] },
} satisfies Record<string, { indexes: string[]; uniqueIndexes: string[] }>;
export type ConfigCollection = keyof typeof CONFIG_COLLECTIONS;

/** Plugin settings holding one JSON value each. */
export const CONFIG_SETTINGS = {
	webSearch: "webSearch",
	pluginTools: "pluginTools",
} as const;

export interface RecordFilter {
	bundleId?: string | null;
	enabled?: boolean;
}

/**
 * One storage collection. Reads parse with the record's schema and skip rows
 * that don't parse. `put` throws PortError "conflict" on a unique clash and
 * "invalid" when the record doesn't parse or the collection is full.
 */
export interface RecordStore<T extends { id: string }> {
	list(filter?: RecordFilter): Promise<readonly T[]>;
	get(id: string): Promise<T | null>;
	put(record: T): Promise<T>;
	/** Whether a record was deleted. */
	delete(id: string): Promise<boolean>;
}

/** One JSON setting. `get` returns the schema defaults when unset or unreadable. */
export interface ValueStore<T> {
	get(): Promise<T>;
	set(value: T): Promise<T>;
}

export interface ConfigStore {
	mcpServers: RecordStore<McpServerConfig>;
	skills: RecordStore<SkillRecord>;
	presets: RecordStore<PresetRecord>;
	bundles: RecordStore<BundleRecord>;
	webSearch: ValueStore<WebSearchSettings>;
	pluginTools: ValueStore<PluginToolAccess>;
}

// ── Extensions: plugin routes ───────────────────────────────────────────────

/** Plugin route names, under /_emdash/api/plugins/emdash-assistant/. All need plugins:manage. */
export const EXTENSION_ROUTES = {
	mcpServers: "mcp/servers",
	mcpServersDelete: "mcp/servers/delete",
	mcpServersSecret: "mcp/servers/secret",
	mcpServersTest: "mcp/servers/test",
	skills: "skills",
	skillsGet: "skills/get",
	skillsDelete: "skills/delete",
	skillsImport: "skills/import",
	presets: "presets",
	presetsDelete: "presets/delete",
	bundles: "bundles",
	bundlesPreview: "bundles/preview",
	bundlesInstall: "bundles/install",
	bundlesToggle: "bundles/toggle",
	bundlesUninstall: "bundles/uninstall",
	pluginTools: "plugin-tools",
	webSearch: "web-search",
	webSearchKey: "web-search/key",
} as const;
export type ExtensionRouteName = (typeof EXTENSION_ROUTES)[keyof typeof EXTENSION_ROUTES];

/** Suffix of the injected plugin tool catalog endpoint, after the chat path. */
export const PLUGIN_TOOLS_PATH_SUFFIX = "/plugin-tools";
export const pluginToolsPathFor = (chatPath: string): string =>
	`${chatPath}${PLUGIN_TOOLS_PATH_SUFFIX}`;

/** Logs carry names and codes, never values. */
export interface ExtensionLogger {
	warn(event: string, detail?: Readonly<Record<string, string | number | boolean | null>>): void;
}

/** What an extension route handler may use. Built per request by settings/extension-routes.ts. */
export interface ExtensionRouteDeps {
	config: ConfigStore;
	secrets: SecretPort;
	env: Record<string, unknown>;
	options: ResolvedAssistantOptions;
	/** Saved provider settings, for features that depend on the provider. */
	provider: ProviderSettings | null;
	fetch: typeof fetch;
	now(): Date;
	newId(): string;
	log: ExtensionLogger;
}

export type ExtensionRouteMethod = "GET" | "POST";

/**
 * A plain route handler. `input` is the parsed JSON body (POST) or query
 * (GET), unvalidated. Throw PortError for refusals; return JSON-safe data
 * without secrets.
 */
export interface ExtensionRoute {
	methods: readonly ExtensionRouteMethod[];
	handler(deps: ExtensionRouteDeps, input: unknown, method: ExtensionRouteMethod): Promise<unknown>;
}

export type ExtensionRoutes = Readonly<Partial<Record<ExtensionRouteName, ExtensionRoute>>>;

// ── Extensions: chat tool sources ───────────────────────────────────────────

export const TOOL_SOURCE_IDS = ["mcp", "skills", "plugins", "web", "bundles"] as const;
export type ToolSourceId = (typeof TOOL_SOURCE_IDS)[number];

/** Everything a tool source may use for one chat request. */
export interface ExtensionContext {
	user: User;
	can(permission: Permission): boolean;
	provider: ProviderSettings;
	config: ConfigStore;
	secrets: SecretPort;
	env: Record<string, unknown>;
	options: ResolvedAssistantOptions;
	fetch: typeof fetch;
	/** Aborts when the client disconnects or the request ends. */
	signal: AbortSignal;
	now(): Date;
	/** Ids of enabled bundles; see isActive. */
	enabledBundleIds: ReadonlySet<string>;
	/** Enabled bundle records, for their system prompts. */
	enabledBundles: readonly BundleRecord[];
	/** Null when EmDash's MCP tools aren't reachable from this request. */
	pluginTools: PluginToolsPort | null;
	/** Whether the approval secret is set. Without it, approval tools are dropped. */
	approvalsAvailable: boolean;
	log: ExtensionLogger;
}

/**
 * What one source adds to a chat request. `approval` names the tools in
 * `tools` that need approval in the chat. `instructions` are lines for the
 * system prompt. `close` releases what the source opened (MCP clients) and
 * is called once when the response ends, fails or is cancelled.
 */
export interface ToolContribution {
	source: ToolSourceId;
	tools: ToolSet;
	approval: ReadonlySet<string>;
	instructions: readonly string[];
	close(): Promise<void>;
}

export type ToolSource = (ctx: ExtensionContext) => Promise<ToolContribution>;

/** Pure: a contribution with no tools, for a source that's off or failed. */
export const emptyContribution = (
	source: ToolSourceId,
	instructions: readonly string[] = [],
): ToolContribution => ({
	source,
	tools: {},
	approval: new Set(),
	instructions,
	close: async () => undefined,
});

/** A catalog entry for the admin: the tool without its input schema. */
export type PluginToolCatalogEntry = Omit<PluginToolInfo, "inputSchema">;

/** Answer of GET on the plugin tool catalog endpoint. */
export interface PluginToolCatalog {
	tools: readonly PluginToolCatalogEntry[];
}
