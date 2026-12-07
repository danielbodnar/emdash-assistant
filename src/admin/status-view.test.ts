import { describe, expect, test } from "bun:test";
import { statusView } from "./status-view.ts";

const settingsHref = "/_emdash/admin/plugins/emdash-assistant/settings";

describe("statusView", () => {
	test("no answer yet is loading", () => {
		expect(statusView(null)).toEqual({ kind: "loading" });
	});

	test("configured is ready", () => {
		expect(statusView({ ok: true, value: { configured: true } })).toEqual({ kind: "ready" });
	});

	test.each(["no-settings", "no-key", "no-binding"] as const)(
		"%s links to the settings page",
		(reason) => {
			const view = statusView({ ok: true, value: { configured: false, reason } });
			expect(view.kind).toBe("blocked");
			expect(view.kind === "blocked" && view.settingsHref).toBe(settingsHref);
		},
	);

	test("not configured without a reason asks for an administrator, with no link", () => {
		const view = statusView({ ok: true, value: { configured: false } });
		expect(view).toMatchObject({ kind: "blocked", settingsHref: null });
	});

	test("401 links to EmDash's sign-in page, not settings", () => {
		const view = statusView({ ok: false, status: 401, message: "x" });
		expect(view).toMatchObject({
			kind: "blocked",
			title: "Sign in again",
			settingsHref: null,
			signInHref: "/_emdash/admin/login",
		});
	});

	test("403 says the role can't use it", () => {
		const view = statusView({ ok: false, status: 403, message: "x" });
		expect(view).toMatchObject({
			kind: "blocked",
			title: "The assistant isn't available to your role",
			settingsHref: null,
		});
	});

	test("other failures show the message", () => {
		const view = statusView({ ok: false, status: 500, message: "Try again." });
		expect(view).toMatchObject({ kind: "blocked", body: "Try again." });
	});
});
