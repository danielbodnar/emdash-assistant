/**
 * Shared contract for emdash-assistant.
 *
 * Every module imports its types from here. Ports are small interfaces over
 * I/O (EmDash settings, Cloudflare APIs, EmDash content, GitHub, rate limits)
 * so tools and the endpoint can be tested with plain objects.
 */
import type { Permission, User } from "@emdash-cms/auth";
import { z } from "zod";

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

export const providerSettingsSchema = z.object({
	provider: z.enum(PROVIDERS),
	model: z.string().trim().min(1).max(200),
	gateway: gatewayId.optional(),
	baseURL: z.url({ protocol: /^https$/ }).optional(),
	keyStore: z.enum(KEY_STORES).default("settings"),
	systemPrompt: z.string().max(8000).default(""),
	minRole: z.enum(ROLE_NAMES).default("editor"),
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
	publish(collection: string, id: string): Promise<EntrySummary>;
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
	can(permission: Permission): boolean;
	/** Origin-relative admin base, e.g. "/_emdash/admin". */
	adminBase: string;
}
