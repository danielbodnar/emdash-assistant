/**
 * Maps GitHub HTTP failures to PortErrors with short, safe messages.
 * Never includes the response body, the URL or the token.
 */
import { type PortError, type PortErrorCode, portError } from "../types.ts";

export interface GitHubFailure {
	status: number;
	/** What was being attempted, e.g. "read src/app.ts". */
	action: string;
	/** True when GitHub's rate-limit headers say the quota is spent. */
	rateLimited?: boolean;
	/** Overrides the mapping for 422, which means different things per endpoint. */
	unprocessable?: { code: PortErrorCode; message: string };
}

export const isRateLimited = (status: number, headers: Headers): boolean =>
	status === 429 ||
	(status === 403 && (headers.get("x-ratelimit-remaining") === "0" || headers.has("retry-after")));

export const githubError = ({
	status,
	action,
	rateLimited = false,
	unprocessable,
}: GitHubFailure): PortError => {
	if (rateLimited) return portError("unavailable", "GitHub rate limit reached. Try again later.");
	switch (status) {
		case 401:
			return portError("forbidden", "GitHub rejected the token. Check GITHUB_TOKEN.");
		case 403:
			return portError("forbidden", `The GitHub token isn't allowed to ${action}.`);
		case 404:
			return portError("not-found", `Couldn't ${action}: not found on GitHub.`);
		case 409:
			return portError("conflict", `Couldn't ${action}: GitHub reported a conflict.`);
		case 422:
			return unprocessable
				? portError(unprocessable.code, unprocessable.message)
				: portError("invalid", `GitHub refused to ${action}.`);
		default:
			return portError("unavailable", `GitHub failed to ${action} (HTTP ${status}).`);
	}
};
