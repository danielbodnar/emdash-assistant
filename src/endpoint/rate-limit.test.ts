import { describe, expect, test } from "bun:test";
import { DEFAULT_RETRY_AFTER_SECONDS, rateLimiterFromBinding } from "./rate-limit.ts";

describe("rateLimiterFromBinding", () => {
	test("null without a binding", () => {
		expect(rateLimiterFromBinding(undefined)).toBeNull();
		expect(rateLimiterFromBinding({})).toBeNull();
	});

	test("passes the key and reports success", async () => {
		const keys: string[] = [];
		const limiter = rateLimiterFromBinding({
			limit: async ({ key }: { key: string }) => {
				keys.push(key);
				return { success: true };
			},
		});
		expect(await limiter?.limit("user-1")).toEqual({ success: true });
		expect(keys).toEqual(["user-1"]);
	});

	test("adds a retry delay on failure", async () => {
		const limiter = rateLimiterFromBinding({ limit: async () => ({ success: false }) });
		expect(await limiter?.limit("user-1")).toEqual({
			success: false,
			retryAfterSeconds: DEFAULT_RETRY_AFTER_SECONDS,
		});
	});
});
