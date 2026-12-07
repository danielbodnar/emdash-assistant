/**
 * Pure helpers for the settings shell and its shared fields: what a secret's
 * status says, how ids for hints and errors tie to a control, and which nav
 * clicks the shell handles itself.
 */
import type { SecretStatus } from "../../types.ts";

export const SECRET_STORE_LABEL = "Stored in EmDash encrypted settings";

export interface SecretStatusView {
	label: "Key set" | "No key set";
	/** Where it's stored; null when unset. */
	store: string | null;
	/** ISO 8601 save time; null when unset or unknown. */
	savedAt: string | null;
}

/** Pure: what a secret field says about its stored value. Never the value. */
export const describeSecretStatus = (status: SecretStatus): SecretStatusView =>
	status.set
		? { label: "Key set", store: SECRET_STORE_LABEL, savedAt: status.updatedAt }
		: { label: "No key set", store: null, savedAt: null };

/**
 * Pure: the status as one line, e.g. "Key set · Stored in EmDash encrypted
 * settings · Saved 06/12/2026, 12:00". `formatTime` localizes the time.
 */
export const secretStatusText = (
	status: SecretStatus,
	formatTime: (iso: string) => string,
): string => {
	const view = describeSecretStatus(status);
	return [
		view.label,
		view.store,
		view.savedAt === null ? null : `Saved ${formatTime(view.savedAt)}`,
	]
		.filter((part): part is string => part !== null)
		.join(" · ");
};

/** Pure: a localized time, or the raw text when it isn't a date. */
export const formatSavedAt = (iso: string, locale?: string): string => {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(locale);
};

/** Pure: `aria-describedby` for a control with an optional hint and error. */
export const describedBy = (id: string, hint: boolean, error: boolean): string | undefined =>
	[hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;

/** Pure: whether an error string should mark a control invalid. */
export const hasError = (error: string | null | undefined): error is string =>
	typeof error === "string" && error.trim() !== "";

/**
 * Pure: whether the shell should handle a nav click itself. Modified clicks
 * (new tab, new window) and other buttons keep the browser's behaviour.
 */
export const isPlainClick = (event: {
	button: number;
	metaKey: boolean;
	ctrlKey: boolean;
	shiftKey: boolean;
	altKey: boolean;
}): boolean =>
	event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
