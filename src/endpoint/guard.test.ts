import { describe, expect, test } from "bun:test";
import { GUARD_MESSAGES, guardRequest, type GuardInput } from "./guard.ts";
import { makeUser, ORIGIN } from "./test-fixtures.ts";

const base = (overrides: Partial<GuardInput> = {}): GuardInput => ({
	user: makeUser("editor"),
	minRole: "editor",
	origin: ORIGIN,
	headers: new Headers({ "X-EmDash-Request": "1", Origin: ORIGIN, "Content-Length": "100" }),
	maxBodyBytes: 1024,
	...overrides,
});

describe("guardRequest", () => {
	test("passes a same-origin editor", () => {
		expect(guardRequest(base())).toEqual({ ok: true });
	});

	test("401 without a user", () => {
		expect(guardRequest(base({ user: undefined }))).toEqual({
			ok: false,
			status: 401,
			message: GUARD_MESSAGES.unauthenticated,
		});
	});

	test("401 comes before every other check", () => {
		const result = guardRequest(base({ user: undefined, headers: new Headers() }));
		expect(result).toMatchObject({ status: 401 });
	});

	test("403 below the minimum role", () => {
		expect(guardRequest(base({ user: makeUser("author") }))).toMatchObject({
			ok: false,
			status: 403,
			message: GUARD_MESSAGES.role,
		});
	});

	test("admin passes an editor floor", () => {
		expect(guardRequest(base({ user: makeUser("admin") }))).toEqual({ ok: true });
	});

	test("403 for a disabled user", () => {
		expect(guardRequest(base({ user: makeUser("admin", { disabled: true }) }))).toMatchObject({
			status: 403,
			message: GUARD_MESSAGES.disabled,
		});
	});

	test("403 without X-EmDash-Request", () => {
		const headers = new Headers({ Origin: ORIGIN });
		expect(guardRequest(base({ headers }))).toMatchObject({
			status: 403,
			message: GUARD_MESSAGES.csrf,
		});
	});

	test("403 with X-EmDash-Request other than 1", () => {
		const headers = new Headers({ "X-EmDash-Request": "true", Origin: ORIGIN });
		expect(guardRequest(base({ headers }))).toMatchObject({ status: 403 });
	});

	test("403 with a foreign Origin", () => {
		const headers = new Headers({ "X-EmDash-Request": "1", Origin: "https://evil.example" });
		expect(guardRequest(base({ headers }))).toMatchObject({ status: 403 });
	});

	test("403 with Origin: null", () => {
		const headers = new Headers({ "X-EmDash-Request": "1", Origin: "null" });
		expect(guardRequest(base({ headers }))).toMatchObject({ status: 403 });
	});

	test("accepts the public origin behind a proxy", () => {
		const headers = new Headers({ "X-EmDash-Request": "1", Origin: "https://public.example" });
		const input = base({
			headers,
			origin: "http://internal:8787",
			publicOrigin: "https://public.example",
		});
		expect(guardRequest(input)).toEqual({ ok: true });
	});

	test("accepts a missing Origin with the header", () => {
		expect(guardRequest(base({ headers: new Headers({ "X-EmDash-Request": "1" }) }))).toEqual({
			ok: true,
		});
	});

	test("413 when Content-Length is over the cap", () => {
		const headers = new Headers({
			"X-EmDash-Request": "1",
			Origin: ORIGIN,
			"Content-Length": "2048",
		});
		expect(guardRequest(base({ headers }))).toMatchObject({
			status: 413,
			message: GUARD_MESSAGES.tooLarge,
		});
	});

	test("CSRF is checked before size", () => {
		const headers = new Headers({ Origin: "https://evil.example", "Content-Length": "999999" });
		expect(guardRequest(base({ headers }))).toMatchObject({ status: 403 });
	});

	test("read-only requests skip the CSRF and size checks but not the role", () => {
		expect(guardRequest(base({ headers: new Headers(), readOnly: true }))).toEqual({ ok: true });
		expect(
			guardRequest(base({ headers: new Headers(), readOnly: true, user: makeUser("contributor") })),
		).toMatchObject({ status: 403 });
	});
});
