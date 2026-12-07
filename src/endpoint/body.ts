/**
 * Reading and checking the chat request body.
 *
 * The body is read with a byte cap, since a chunked request has no
 * Content-Length for the guard to check. Only `messages` is taken from it:
 * the client also sends `system`, `tools` and call settings, which the
 * endpoint ignores so the browser can't change the prompt or the tools.
 */
import { safeValidateUIMessages, type UIMessage } from "ai";

export type CappedText =
	| { ok: true; text: string }
	| { ok: false; reason: "too-large" | "unreadable" };

export const readCappedText = async (request: Request, maxBytes: number): Promise<CappedText> => {
	if (!request.body) return { ok: true, text: "" };
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > maxBytes) {
				await reader.cancel().catch(() => {});
				return { ok: false, reason: "too-large" };
			}
			chunks.push(value);
		}
	} catch {
		return { ok: false, reason: "unreadable" };
	}
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	try {
		return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
	} catch {
		return { ok: false, reason: "unreadable" };
	}
};

export type ParsedChatBody = { ok: true; messages: UIMessage[] } | { ok: false; message: string };

export const BODY_MESSAGES = {
	invalidJson: "The request body isn't valid JSON.",
	noMessages: "The request has no messages.",
	invalidMessages: "The request has messages the assistant can't read.",
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

export const parseChatBody = async (text: string): Promise<ParsedChatBody> => {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return { ok: false, message: BODY_MESSAGES.invalidJson };
	}
	if (!isRecord(raw) || !Array.isArray(raw["messages"]) || raw["messages"].length === 0) {
		return { ok: false, message: BODY_MESSAGES.noMessages };
	}
	const validated = await safeValidateUIMessages({ messages: raw["messages"] });
	if (!validated.success) return { ok: false, message: BODY_MESSAGES.invalidMessages };
	return { ok: true, messages: validated.data };
};
