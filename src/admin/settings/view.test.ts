import { describe, expect, test } from "bun:test";
import {
	SECRET_STORE_LABEL,
	describeSecretStatus,
	describedBy,
	formatSavedAt,
	hasError,
	isPlainClick,
	secretStatusText,
} from "./view.ts";

const SAVED = "2026-12-06T12:00:00.000Z";
const format = (iso: string) => `at ${iso}`;

describe("secret status", () => {
	test("a set secret says where it's stored and when it was saved", () => {
		expect(describeSecretStatus({ set: true, updatedAt: SAVED })).toEqual({
			label: "Key set",
			store: SECRET_STORE_LABEL,
			savedAt: SAVED,
		});
		expect(secretStatusText({ set: true, updatedAt: SAVED }, format)).toBe(
			`Key set · Stored in EmDash encrypted settings · Saved at ${SAVED}`,
		);
	});

	test("an unset secret says only that", () => {
		expect(secretStatusText({ set: false, updatedAt: null }, format)).toBe("No key set");
	});

	test("a set secret without a time leaves the time out", () => {
		expect(secretStatusText({ set: true, updatedAt: null }, format)).toBe(
			"Key set · Stored in EmDash encrypted settings",
		);
	});

	test("formatSavedAt localizes a date and keeps anything else as it is", () => {
		expect(formatSavedAt(SAVED, "en-GB")).toBe(new Date(SAVED).toLocaleString("en-GB"));
		expect(formatSavedAt("not a date")).toBe("not a date");
	});
});

describe("describedBy", () => {
	test("ties the hint and the error when present", () => {
		expect(describedBy("f", true, true)).toBe("f-hint f-error");
		expect(describedBy("f", true, false)).toBe("f-hint");
		expect(describedBy("f", false, true)).toBe("f-error");
		expect(describedBy("f", false, false)).toBeUndefined();
	});

	test("hasError ignores empty and blank errors", () => {
		expect(hasError("Use an https URL.")).toBe(true);
		expect(hasError("  ")).toBe(false);
		expect(hasError("")).toBe(false);
		expect(hasError(null)).toBe(false);
		expect(hasError(undefined)).toBe(false);
	});
});

describe("isPlainClick", () => {
	const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

	test("a plain primary click is handled by the shell", () => {
		expect(isPlainClick(click)).toBe(true);
	});

	test("modified and non-primary clicks keep the browser's behaviour", () => {
		expect(isPlainClick({ ...click, metaKey: true })).toBe(false);
		expect(isPlainClick({ ...click, ctrlKey: true })).toBe(false);
		expect(isPlainClick({ ...click, shiftKey: true })).toBe(false);
		expect(isPlainClick({ ...click, altKey: true })).toBe(false);
		expect(isPlainClick({ ...click, button: 1 })).toBe(false);
	});
});
