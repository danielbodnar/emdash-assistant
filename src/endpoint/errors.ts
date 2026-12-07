/**
 * Error handling for the chat endpoint.
 *
 * Clients get a short generic message picked from the error's kind and HTTP
 * status. Logs get a redacted shape: error names and status codes, never a
 * message, body, URL or header, since provider errors can carry request
 * bodies, response bodies and, for some providers, keys in URLs.
 */
import { isPortError } from "../types.ts";

export const CHAT_ERRORS = {
	providerRefused: "The model provider refused the request. Check the assistant settings.",
	providerNotFound: "The model provider doesn't know this model. Check the assistant settings.",
	providerBusy: "The model provider is busy. Try again in a moment.",
	providerFailed: "The assistant couldn't get a reply from the model provider. Try again.",
	approvalInvalid: "That approval couldn't be verified. Ask the assistant again.",
	toolInput: "The assistant called a tool with input it doesn't accept.",
	toolFailed: "A tool failed. Try again.",
	notConfigured:
		"The assistant isn't set up yet. An admin can configure it in the assistant settings.",
	keyUnavailable: "The assistant can't reach its model key. Check the assistant settings.",
	modelUnavailable: "The assistant couldn't load its model. Check the assistant settings.",
	internal: "Something went wrong. Try again.",
	rateLimited: "Too many requests. Wait a moment and try again.",
	methodNotAllowed: "Method not allowed.",
} as const;

const MAX_DEPTH = 6;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null;

/** The error and the errors it wraps (RetryError.lastError, errors[], cause), outermost first. */
export const errorChain = (error: unknown): readonly unknown[] => {
	const chain: unknown[] = [];
	const visit = (value: unknown, depth: number): void => {
		if (depth > MAX_DEPTH || value === undefined || value === null || chain.includes(value)) return;
		chain.push(value);
		if (!isRecord(value)) return;
		visit(value["lastError"], depth + 1);
		if (Array.isArray(value["errors"])) {
			const last: unknown = value["errors"].at(-1);
			visit(last, depth + 1);
		}
		visit(value["cause"], depth + 1);
	};
	visit(error, 0);
	return chain;
};

const SAFE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

const nameOf = (value: unknown): string | null => {
	if (!isRecord(value)) return null;
	const name = value["name"];
	return typeof name === "string" && SAFE_NAME.test(name) ? name : null;
};

const statusOf = (value: unknown): number | null => {
	if (!isRecord(value)) return null;
	for (const key of ["statusCode", "status"]) {
		const code = value[key];
		if (typeof code === "number" && Number.isInteger(code) && code >= 100 && code <= 599) {
			return code;
		}
	}
	return null;
};

/** First HTTP status anywhere in the chain. */
export const providerStatus = (error: unknown): number | null => {
	for (const link of errorChain(error)) {
		const status = statusOf(link);
		if (status !== null) return status;
	}
	return null;
};

const hasName = (error: unknown, names: readonly string[]): boolean =>
	errorChain(error).some((link) => {
		const name = nameOf(link);
		return name !== null && names.includes(name);
	});

/** The message a client sees for an error in the model stream or a tool. */
export const clientMessage = (error: unknown): string => {
	if (isPortError(error)) return error.message;
	if (hasName(error, ["AI_InvalidToolApprovalSignatureError", "AI_InvalidToolApprovalError"])) {
		return CHAT_ERRORS.approvalInvalid;
	}
	if (hasName(error, ["AI_InvalidToolInputError", "AI_NoSuchToolError"])) {
		return CHAT_ERRORS.toolInput;
	}
	const status = providerStatus(error);
	if (status === 401 || status === 403) return CHAT_ERRORS.providerRefused;
	if (status === 404) return CHAT_ERRORS.providerNotFound;
	if (status === 429 || status === 529 || status === 503) return CHAT_ERRORS.providerBusy;
	if (status !== null) return CHAT_ERRORS.providerFailed;
	if (hasName(error, ["AI_APICallError", "AI_RetryError", "AI_LoadAPIKeyError"])) {
		return CHAT_ERRORS.providerFailed;
	}
	return CHAT_ERRORS.internal;
};

export interface RedactedError {
	names: readonly string[];
	status: number | null;
	portCode: string | null;
}

/** Loggable shape of an error: names and status only. */
export const redactError = (error: unknown): RedactedError => {
	const chain = errorChain(error);
	return {
		names: chain.map(nameOf).filter((name): name is string => name !== null),
		status: providerStatus(error),
		portCode: isPortError(error) ? error.code : null,
	};
};

export interface LogEntry {
	event: "emdash-assistant.chat";
	stage: string;
	error?: RedactedError;
	detail?: string;
}

export type Logger = (entry: LogEntry) => void;

export const logError = (log: Logger, stage: string, error: unknown): void =>
	log({ event: "emdash-assistant.chat", stage, error: redactError(error) });
