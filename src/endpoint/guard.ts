/**
 * Pure request checks for the chat endpoint, in order:
 * 401 no user, 403 disabled or role below the floor, 403 missing
 * X-EmDash-Request: 1 or a foreign Origin, 413 declared body over the cap.
 * Rate limiting (429) runs after this. The body read enforces the cap again
 * for requests without a Content-Length.
 */
import { ROLE_LEVEL, type RoleName, type User } from "../types.ts";

export interface GuardInput {
	user: User | undefined;
	minRole: RoleName;
	/** Request origin as the server sees it (new URL(request.url).origin). */
	origin: string;
	/** Public origin from the site config, when it differs behind a proxy. */
	publicOrigin?: string;
	headers: Headers;
	maxBodyBytes: number;
	/** Skip the CSRF and size checks, for safe methods (GET). */
	readOnly?: boolean;
}

export type GuardResult = { ok: true } | { ok: false; status: 401 | 403 | 413; message: string };

export const GUARD_MESSAGES = {
	unauthenticated: "Sign in to use the assistant.",
	disabled: "This account is disabled.",
	role: "Your role can't use the assistant.",
	csrf: "Request blocked: it didn't come from the admin.",
	tooLarge: "The conversation is too long to send. Start a new one.",
} as const;

/** True when the user's role is at least `minRole`. */
export const hasRole = (user: Pick<User, "role">, minRole: RoleName): boolean =>
	user.role >= ROLE_LEVEL[minRole];

const isSameOrigin = (headers: Headers, origin: string, publicOrigin?: string): boolean => {
	if (headers.get("X-EmDash-Request") !== "1") return false;
	const sent = headers.get("Origin");
	// Browsers send Origin on every fetch POST, and can't send the custom header
	// cross-site without a preflight this endpoint never answers. A missing
	// Origin means a non-browser client.
	if (sent === null) return true;
	return sent === origin || (publicOrigin !== undefined && sent === publicOrigin);
};

const declaredLength = (headers: Headers): number | null => {
	const raw = headers.get("Content-Length");
	if (raw === null || !/^\d+$/.test(raw)) return null;
	return Number(raw);
};

export const guardRequest = (input: GuardInput): GuardResult => {
	const { user } = input;
	if (!user) return { ok: false, status: 401, message: GUARD_MESSAGES.unauthenticated };
	if (user.disabled) return { ok: false, status: 403, message: GUARD_MESSAGES.disabled };
	if (!hasRole(user, input.minRole))
		return { ok: false, status: 403, message: GUARD_MESSAGES.role };
	if (input.readOnly) return { ok: true };
	if (!isSameOrigin(input.headers, input.origin, input.publicOrigin)) {
		return { ok: false, status: 403, message: GUARD_MESSAGES.csrf };
	}
	const length = declaredLength(input.headers);
	if (length !== null && length > input.maxBodyBytes) {
		return { ok: false, status: 413, message: GUARD_MESSAGES.tooLarge };
	}
	return { ok: true };
};
