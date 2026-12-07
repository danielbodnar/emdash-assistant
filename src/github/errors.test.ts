import { describe, expect, test } from "bun:test";
import { isPortError } from "../types.ts";
import { githubError, isRateLimited } from "./errors.ts";

const code = (status: number) => githubError({ status, action: "read x" }).code;

describe("githubError", () => {
	test("maps statuses to port error codes", () => {
		expect(code(401)).toBe("forbidden");
		expect(code(403)).toBe("forbidden");
		expect(code(404)).toBe("not-found");
		expect(code(409)).toBe("conflict");
		expect(code(422)).toBe("invalid");
		expect(code(500)).toBe("unavailable");
		expect(code(502)).toBe("unavailable");
	});

	test("422 can be overridden per endpoint", () => {
		const e = githubError({
			status: 422,
			action: "create branch x",
			unprocessable: { code: "conflict", message: "Branch x already exists." },
		});
		expect(e.code).toBe("conflict");
		expect(e.message).toBe("Branch x already exists.");
	});

	test("rate limiting wins over the status", () => {
		const e = githubError({ status: 403, action: "read x", rateLimited: true });
		expect(e.code).toBe("unavailable");
		expect(e.message).toContain("rate limit");
	});

	test("is a PortError", () => {
		expect(isPortError(githubError({ status: 404, action: "read x" }))).toBe(true);
	});
});

describe("isRateLimited", () => {
	test("reads GitHub's headers", () => {
		expect(isRateLimited(429, new Headers())).toBe(true);
		expect(isRateLimited(403, new Headers({ "x-ratelimit-remaining": "0" }))).toBe(true);
		expect(isRateLimited(403, new Headers({ "retry-after": "60" }))).toBe(true);
		expect(isRateLimited(403, new Headers({ "x-ratelimit-remaining": "4999" }))).toBe(false);
		expect(isRateLimited(404, new Headers({ "x-ratelimit-remaining": "0" }))).toBe(false);
	});
});
