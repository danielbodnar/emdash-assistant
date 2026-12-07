import { describe, expect, test } from "bun:test";
import { memoryConfigStore, memorySecretPort } from "../config/test-fixtures.ts";
import { resolveOptions } from "../options.ts";
import {
	EXTENSION_ROUTES,
	isPortError,
	pluginToolAccessSchema,
	type ExtensionRouteDeps,
} from "../types.ts";
import { pluginToolRoutes } from "./routes.ts";

const deps = (config = memoryConfigStore()): ExtensionRouteDeps => ({
	config,
	secrets: memorySecretPort(),
	env: {},
	options: resolveOptions(),
	provider: null,
	fetch: (async () => new Response(null)) as unknown as typeof fetch,
	now: () => new Date("2026-12-06T00:00:00.000Z"),
	newId: () => "id-1",
	log: { warn: () => undefined },
});

const route = pluginToolRoutes[EXTENSION_ROUTES.pluginTools];

describe("plugin-tools route", () => {
	test("answers GET and POST", () => {
		expect(route?.methods).toEqual(["GET", "POST"]);
	});

	test("GET returns the defaults when nothing is saved: every plugin off", async () => {
		expect(await route?.handler(deps(), {}, "GET")).toEqual({ plugins: {} });
	});

	test("POST saves valid access and returns it with defaults filled in", async () => {
		const config = memoryConfigStore();
		const saved = await route?.handler(
			deps(config),
			{ plugins: { forms: { enabled: true, tools: { list_submissions: { enabled: true } } } } },
			"POST",
		);
		const expected = {
			plugins: {
				forms: { enabled: true, tools: { list_submissions: { enabled: true, approval: true } } },
			},
		};
		expect(saved).toEqual(expected);
		expect(await config.pluginTools.get()).toEqual(expected);
	});

	test("POST refuses invalid access and saves nothing", async () => {
		const config = memoryConfigStore();
		const failure = await route
			?.handler(deps(config), { plugins: { forms: { enabled: "yes" } } }, "POST")
			.catch((error: unknown) => error);
		expect(isPortError(failure) && failure.code).toBe("invalid");
		expect(await config.pluginTools.get()).toEqual(pluginToolAccessSchema.parse({}));
	});
});
