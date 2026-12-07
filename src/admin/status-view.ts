/**
 * What the chat page shows before the thread: loading, ready, or a reason the
 * assistant can't run, with a link to the settings page when the user can fix it.
 */
import { ADMIN_BASE, pluginPageHref } from "./api.ts";
import type { ApiResult } from "./api.ts";
import type { ChatStatus } from "../types.ts";

export type StatusView =
	| { kind: "loading" }
	| { kind: "ready" }
	| {
			kind: "blocked";
			title: string;
			body: string;
			/** Only for reasons an admin can fix; the server sends a reason to admins only. */
			settingsHref: string | null;
			/** EmDash's sign-in page, when the session has ended. */
			signInHref?: string;
	  };

export const SETTINGS_PAGE = "/settings";
export const SIGN_IN_HREF = `${ADMIN_BASE}/login`;

export const statusView = (result: ApiResult<ChatStatus> | null): StatusView => {
	if (result === null) return { kind: "loading" };
	if (!result.ok) {
		if (result.status === 401) {
			return {
				kind: "blocked",
				title: "Sign in again",
				body: "Your session has ended.",
				settingsHref: null,
				signInHref: SIGN_IN_HREF,
			};
		}
		if (result.status === 403) {
			return {
				kind: "blocked",
				title: "The assistant isn't available to your role",
				body: "An administrator sets which roles can use the assistant.",
				settingsHref: null,
			};
		}
		return {
			kind: "blocked",
			title: "Couldn't load the assistant",
			body: result.message,
			settingsHref: null,
		};
	}
	if (result.value.configured) return { kind: "ready" };
	const settingsHref = pluginPageHref(SETTINGS_PAGE);
	switch (result.value.reason) {
		case "no-settings":
			return {
				kind: "blocked",
				title: "The assistant isn't set up",
				body: "Choose a model provider and a model in the assistant settings.",
				settingsHref,
			};
		case "no-key":
			return {
				kind: "blocked",
				title: "The provider needs an API key",
				body: "Add the provider's API key in the assistant settings.",
				settingsHref,
			};
		case "no-binding":
			return {
				kind: "blocked",
				title: "Workers AI isn't bound to this site",
				body: "Add the AI binding to the Worker's configuration, or pick another provider in the assistant settings.",
				settingsHref,
			};
		default:
			return {
				kind: "blocked",
				title: "The assistant isn't set up",
				body: "Ask an administrator to configure it.",
				settingsHref: null,
			};
	}
};
