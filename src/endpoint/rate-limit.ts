/**
 * RateLimiterPort over a Workers rate-limit binding (`ratelimits` in
 * wrangler.jsonc). The binding answers only success or failure, so the
 * Retry-After value is the binding's shortest period.
 */
import type { RateLimiterPort } from "../types.ts";

/** Workers rate-limit periods are 10 or 60 seconds. */
export const DEFAULT_RETRY_AFTER_SECONDS = 10;

interface RateLimitBinding {
	limit(options: { key: string }): Promise<{ success: boolean }>;
}

const isRateLimitBinding = (value: unknown): value is RateLimitBinding =>
	typeof value === "object" &&
	value !== null &&
	typeof (value as Partial<RateLimitBinding>).limit === "function";

export const rateLimiterFromBinding = (binding: unknown): RateLimiterPort | null =>
	isRateLimitBinding(binding)
		? {
				limit: async (key) => {
					const { success } = await binding.limit({ key });
					return success
						? { success }
						: { success, retryAfterSeconds: DEFAULT_RETRY_AFTER_SECONDS };
				},
			}
		: null;
