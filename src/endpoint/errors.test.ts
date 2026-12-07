import { describe, expect, test } from "bun:test";
import { APICallError, RetryError } from "ai";
import { portError } from "../types.ts";
import { CHAT_ERRORS, clientMessage, errorChain, providerStatus, redactError } from "./errors.ts";

const SECRET = "sk-ant-api03-SECRETSECRET";

const apiError = (statusCode: number) =>
	new APICallError({
		message: `Invalid x-api-key ${SECRET}`,
		url: `https://api.example/v1/messages?key=${SECRET}`,
		requestBodyValues: { apiKey: SECRET },
		statusCode,
		responseBody: `{"error":{"message":"invalid key ${SECRET}"}}`,
		responseHeaders: { "x-request-id": "r1" },
	});

describe("clientMessage", () => {
	test("provider 401 maps to the settings message", () => {
		expect(clientMessage(apiError(401))).toBe(CHAT_ERRORS.providerRefused);
		expect(CHAT_ERRORS.providerRefused).toBe(
			"The model provider refused the request. Check the assistant settings.",
		);
	});

	test("provider 403 maps to the settings message", () => {
		expect(clientMessage(apiError(403))).toBe(CHAT_ERRORS.providerRefused);
	});

	test("finds the status inside a RetryError", () => {
		const error = new RetryError({
			message: "failed after retries",
			reason: "maxRetriesExceeded",
			errors: [apiError(500), apiError(429)],
		});
		expect(clientMessage(error)).toBe(CHAT_ERRORS.providerBusy);
	});

	test("finds the status in a cause", () => {
		expect(clientMessage(new Error("wrapped", { cause: apiError(404) }))).toBe(
			CHAT_ERRORS.providerNotFound,
		);
	});

	test("other provider statuses map to a generic failure", () => {
		expect(clientMessage(apiError(500))).toBe(CHAT_ERRORS.providerFailed);
	});

	test("port errors keep their safe message", () => {
		expect(clientMessage(portError("forbidden", "You can't publish this entry."))).toBe(
			"You can't publish this entry.",
		);
	});

	test("unknown errors get the internal message", () => {
		expect(clientMessage(new TypeError(`boom ${SECRET}`))).toBe(CHAT_ERRORS.internal);
		expect(clientMessage("a string")).toBe(CHAT_ERRORS.internal);
	});

	test("no message ever contains the provider text", () => {
		for (const status of [400, 401, 403, 404, 429, 500]) {
			expect(clientMessage(apiError(status))).not.toContain(SECRET);
		}
	});
});

describe("redactError", () => {
	test("keeps names and status, drops messages, URLs and bodies", () => {
		const redacted = redactError(apiError(401));
		expect(redacted).toEqual({ names: ["AI_APICallError"], status: 401, portCode: null });
		expect(JSON.stringify(redacted)).not.toContain(SECRET);
	});

	test("records the port error code", () => {
		expect(redactError(portError("unavailable", "x")).portCode).toBe("unavailable");
	});

	test("drops names that aren't identifiers", () => {
		const odd = Object.assign(new Error("x"), { name: `bad name ${SECRET}` });
		expect(redactError(odd).names).toEqual([]);
	});
});

describe("errorChain", () => {
	test("stops on cycles", () => {
		const a: Record<string, unknown> = { name: "A" };
		const b: Record<string, unknown> = { name: "B", cause: a };
		a["cause"] = b;
		expect(errorChain(a)).toHaveLength(2);
	});

	test("providerStatus is null without a status", () => {
		expect(providerStatus(new Error("x"))).toBeNull();
	});
});
