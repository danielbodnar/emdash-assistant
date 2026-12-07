/**
 * The chat endpoint's request handling, built from injected dependencies so
 * it runs in tests without EmDash, Cloudflare or a model provider.
 *
 * POST: guard → rate limit → settings → role floor → body → model auth →
 * model → tools → streamText → UI message stream.
 * GET: ChatStatus for the chat page.
 *
 * Refusals are plain text with a short message, which AssistantChatTransport
 * surfaces as the error text. Nothing from a provider error reaches the client.
 */
import {
	convertToModelMessages,
	createUIMessageStreamResponse,
	stepCountIs,
	streamText,
	toUIMessageStream,
	type LanguageModel,
	type ToolSet,
} from "ai";
import {
	isPortError,
	type ContentPort,
	type GitHubPort,
	type KeyStorePort,
	type Permission,
	type ProviderAuth,
	type ProviderSettings,
	type RateLimiterPort,
	type ResolvedAssistantOptions,
	type ToolContext,
	type User,
} from "../types.ts";
import { approvalConfig, approvalSecret, withoutApprovalTools } from "./approval.ts";
import { parseChatBody, readCappedText } from "./body.ts";
import { CHAT_ERRORS, clientMessage, logError, type Logger } from "./errors.ts";
import { GUARD_MESSAGES, guardRequest, hasRole } from "./guard.ts";
import { buildSystemPrompt } from "./prompt.ts";
import { keyTarget } from "../secrets/available.ts";
import { chatStatus, effectiveMinRole } from "./status.ts";

export const ADMIN_BASE = "/_emdash/admin";

/** The parts of Astro's APIContext the endpoint reads. */
export interface ChatContext {
	request: Request;
	locals: App.Locals;
	/** `site` from the Astro config: the public origin behind a proxy. */
	site: URL | undefined;
	/** Astro's route cache, passed to EmDash's handlers. */
	cache: unknown;
}

export type ChatEnv = Record<string, unknown>;

export interface ChatDeps {
	options: ResolvedAssistantOptions;
	env(): Promise<ChatEnv>;
	loadSettings(ctx: ChatContext): Promise<ProviderSettings | null>;
	/** The configured key store, or null when this deployment can't use it. */
	keyStore(
		settings: ProviderSettings,
		env: ChatEnv,
		ctx: ChatContext,
	): Promise<KeyStorePort | null>;
	rateLimiter(env: ChatEnv): RateLimiterPort | null;
	resolveModel(settings: ProviderSettings, auth: ProviderAuth, env: { ai?: Ai }): LanguageModel;
	contentPort(ctx: ChatContext, adminBase: string): ContentPort;
	/** A port for the configured repo, or null without a repo or token. */
	githubPort(env: ChatEnv): GitHubPort | null;
	buildTools(ctx: ToolContext): ToolSet;
	can(user: User, permission: Permission): boolean;
	log: Logger;
}

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

const refuse = (status: number, message: string, headers: Record<string, string> = {}): Response =>
	new Response(message, {
		status,
		headers: { "Content-Type": "text/plain; charset=utf-8", ...NO_STORE, ...headers },
	});

const userOf = (ctx: ChatContext): User | undefined => (ctx.locals as { user?: User }).user;

const isAiBinding = (value: unknown): value is Ai =>
	typeof value === "object" && value !== null && typeof (value as Partial<Ai>).run === "function";

const aiBindingOf = (env: ChatEnv, name: string): Ai | undefined => {
	const binding = env[name];
	return isAiBinding(binding) ? binding : undefined;
};

type Step<T> = { ok: true; value: T } | { ok: false; response: Response };

/** Model auth for the settings: the AI binding, or the key store's answer. */
const resolveAuth = async (
	deps: ChatDeps,
	settings: ProviderSettings,
	env: ChatEnv,
	ctx: ChatContext,
): Promise<Step<ProviderAuth>> => {
	const target = keyTarget(settings);
	if (target === null) {
		return aiBindingOf(env, deps.options.aiBinding)
			? { ok: true, value: { kind: "binding" } }
			: { ok: false, response: refuse(503, CHAT_ERRORS.notConfigured) };
	}
	try {
		const store = await deps.keyStore(settings, env, ctx);
		if (!store) return { ok: false, response: refuse(503, CHAT_ERRORS.notConfigured) };
		return { ok: true, value: await store.resolve(target) };
	} catch (error) {
		logError(deps.log, "key", error);
		const message = isPortError(error) ? error.message : CHAT_ERRORS.keyUnavailable;
		return { ok: false, response: refuse(503, message) };
	}
};

/** Tool context bound to the user. GitHub only with plugins:manage, a repo and a token. */
const toolContext = (deps: ChatDeps, user: User, env: ChatEnv, ctx: ChatContext): ToolContext => {
	const can = (permission: Permission) => deps.can(user, permission);
	const github = can("plugins:manage") ? deps.githubPort(env) : null;
	return {
		user,
		content: deps.contentPort(ctx, ADMIN_BASE),
		...(github ? { github } : {}),
		can,
		adminBase: ADMIN_BASE,
	};
};

export interface ChatHandlers {
	GET(ctx: ChatContext): Promise<Response>;
	POST(ctx: ChatContext): Promise<Response>;
	ALL(ctx: ChatContext): Promise<Response>;
}

export const createChatHandlers = (deps: ChatDeps): ChatHandlers => {
	const { options } = deps;

	const GET = async (ctx: ChatContext): Promise<Response> => {
		const user = userOf(ctx);
		const guard = guardRequest({
			user,
			minRole: options.minRole,
			origin: new URL(ctx.request.url).origin,
			headers: ctx.request.headers,
			maxBodyBytes: options.maxBodyBytes,
			readOnly: true,
		});
		if (!guard.ok) return refuse(guard.status, guard.message);
		if (!user) return refuse(401, GUARD_MESSAGES.unauthenticated);
		try {
			const env = await deps.env();
			const settings = await deps.loadSettings(ctx);
			if (settings && !hasRole(user, effectiveMinRole(options.minRole, settings))) {
				return refuse(403, GUARD_MESSAGES.role);
			}
			const target = settings ? keyTarget(settings) : null;
			const store = settings && target ? await deps.keyStore(settings, env, ctx) : null;
			const keySet = store && target ? (await store.status(target)).set : false;
			const status = chatStatus({
				settings,
				hasAiBinding: aiBindingOf(env, options.aiBinding) !== undefined,
				keySet,
				canManage: deps.can(user, "plugins:manage"),
			});
			return Response.json(status, { headers: NO_STORE });
		} catch (error) {
			logError(deps.log, "status", error);
			return refuse(503, CHAT_ERRORS.internal);
		}
	};

	const POST = async (ctx: ChatContext): Promise<Response> => {
		const { request } = ctx;
		const user = userOf(ctx);
		const guard = guardRequest({
			user,
			minRole: options.minRole,
			origin: new URL(request.url).origin,
			...(ctx.site ? { publicOrigin: ctx.site.origin } : {}),
			headers: request.headers,
			maxBodyBytes: options.maxBodyBytes,
		});
		if (!guard.ok) return refuse(guard.status, guard.message);
		if (!user) return refuse(401, GUARD_MESSAGES.unauthenticated);

		let env: ChatEnv;
		let settings: ProviderSettings | null;
		try {
			env = await deps.env();
			const limiter = deps.rateLimiter(env);
			if (limiter) {
				const verdict = await limiter.limit(`${options.chatPath}:${user.id}`);
				if (!verdict.success) {
					const retryAfter = String(verdict.retryAfterSeconds ?? 60);
					return refuse(429, CHAT_ERRORS.rateLimited, { "Retry-After": retryAfter });
				}
			}
			settings = await deps.loadSettings(ctx);
		} catch (error) {
			logError(deps.log, "setup", error);
			return refuse(503, CHAT_ERRORS.internal);
		}
		if (!settings) return refuse(503, CHAT_ERRORS.notConfigured);
		if (!hasRole(user, effectiveMinRole(options.minRole, settings))) {
			return refuse(403, GUARD_MESSAGES.role);
		}

		const body = await readCappedText(request, options.maxBodyBytes);
		if (!body.ok) {
			return body.reason === "too-large"
				? refuse(413, GUARD_MESSAGES.tooLarge)
				: refuse(400, "The request body couldn't be read.");
		}
		const parsed = await parseChatBody(body.text);
		if (!parsed.ok) return refuse(400, parsed.message);

		const auth = await resolveAuth(deps, settings, env, ctx);
		if (!auth.ok) return auth.response;

		try {
			const ai = aiBindingOf(env, options.aiBinding);
			const model = deps.resolveModel(settings, auth.value, ai ? { ai } : {});
			const secret = approvalSecret(env[options.approvalSecretEnv]);
			const allTools = deps.buildTools(toolContext(deps, user, env, ctx));
			const tools = secret ? allTools : withoutApprovalTools(allTools);
			const system = buildSystemPrompt({
				siteOrigin: ctx.site?.origin ?? new URL(request.url).origin,
				adminBase: ADMIN_BASE,
				userName: user.name,
				userRole: user.role,
				toolNames: Object.keys(tools),
				approvalsAvailable: secret !== null,
				siteInstructions: settings.systemPrompt,
			});
			const messages = await convertToModelMessages(parsed.messages, {
				tools,
				ignoreIncompleteToolCalls: true,
			});
			const result = streamText({
				model,
				system,
				messages,
				tools,
				toolApproval: approvalConfig(tools),
				...(secret ? { experimental_toolApprovalSecret: secret } : {}),
				stopWhen: stepCountIs(options.maxSteps),
				abortSignal: request.signal,
				onError: ({ error }) => logError(deps.log, "stream", error),
			});
			return createUIMessageStreamResponse({
				headers: NO_STORE,
				stream: toUIMessageStream({
					stream: result.stream,
					tools,
					originalMessages: parsed.messages,
					onError: clientMessage,
				}),
			});
		} catch (error) {
			logError(deps.log, "model", error);
			return refuse(503, isPortError(error) ? error.message : CHAT_ERRORS.modelUnavailable);
		}
	};

	const ALL = async (ctx: ChatContext): Promise<Response> => {
		const method = ctx.request.method.toUpperCase();
		if (method === "GET" || method === "HEAD") return GET(ctx);
		if (method === "POST") return POST(ctx);
		return refuse(405, CHAT_ERRORS.methodNotAllowed, { Allow: "GET, POST" });
	};

	return { GET, POST, ALL };
};
