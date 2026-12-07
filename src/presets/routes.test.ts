import { describe, expect, test } from "bun:test";
import {
	memoryConfigStore,
	memorySecretPort,
	presetFixture,
	type MemoryConfigInit,
} from "../config/test-fixtures.ts";
import {
	EXTENSION_LIMITS,
	EXTENSION_ROUTES,
	isPortError,
	type ExtensionRouteDeps,
	type ExtensionRouteMethod,
	type ExtensionRouteName,
	type PresetRecord,
} from "../types.ts";
import { presetRoutes } from "./routes.ts";

const STAMP = "2026-12-07T00:00:00.000Z";

const deps = (init: MemoryConfigInit = {}) => {
	let next = 0;
	const config = memoryConfigStore(init);
	return {
		config,
		value: {
			config,
			secrets: memorySecretPort(),
			env: {},
			options: {},
			provider: null,
			fetch: (() => Promise.reject(new Error("no network"))) as unknown as typeof fetch,
			now: () => new Date(STAMP),
			newId: () => `new-${++next}`,
			log: { warn: () => undefined },
		} as unknown as ExtensionRouteDeps,
	};
};

const call = (
	d: ExtensionRouteDeps,
	route: ExtensionRouteName,
	input: unknown,
	method: ExtensionRouteMethod = "POST",
) => {
	const handler = presetRoutes[route];
	if (handler === undefined) throw new Error(`no route ${route}`);
	expect(handler.methods).toContain(method);
	return handler.handler(d, input, method);
};

const failure = async (promise: Promise<unknown>) => {
	const error = await promise.then(
		() => null,
		(reason: unknown) => reason,
	);
	if (!isPortError(error)) throw new Error("expected a PortError");
	return { code: error.code, message: error.message };
};

const newPreset = {
	command: "/draft-newsletter",
	label: "Draft newsletter",
	prompt: "Draft this month's newsletter.",
	skills: ["newsletter-voice"],
};

describe("presets route", () => {
	test("adds a preset, dropping the leading slash", async () => {
		const { value } = deps();
		const record = (await call(value, EXTENSION_ROUTES.presets, newPreset)) as PresetRecord;
		expect(record).toMatchObject({
			id: "new-1",
			command: "draft-newsletter",
			label: "Draft newsletter",
			description: "",
			skills: ["newsletter-voice"],
			tools: [],
			enabled: true,
			bundleId: null,
			createdAt: STAMP,
			updatedAt: STAMP,
		});
	});

	test("lists presets by command", async () => {
		const { value } = deps({
			presets: [
				presetFixture({ id: "1", command: "zeta" }),
				presetFixture({ id: "2", command: "alpha" }),
			],
		});
		const list = (await call(value, EXTENSION_ROUTES.presets, {}, "GET")) as PresetRecord[];
		expect(list.map((preset) => preset.command)).toEqual(["alpha", "zeta"]);
	});

	test("a duplicate command fails and leaves the existing preset unchanged", async () => {
		const existing = presetFixture();
		const { value, config } = deps({ presets: [existing] });
		expect(
			await failure(call(value, EXTENSION_ROUTES.presets, { ...newPreset, label: "Other" })),
		).toEqual({ code: "conflict", message: "Another preset already uses /draft-newsletter." });
		expect(config.presets.rows.get(existing.id)).toEqual(existing);
		expect(config.presets.rows.size).toBe(1);
	});

	test("a new preset needs a command, label and prompt", async () => {
		const { value } = deps();
		expect(
			await failure(call(value, EXTENSION_ROUTES.presets, { label: "x", prompt: "y" })),
		).toEqual({ code: "invalid", message: "command: A new preset needs a command." });
		expect(
			(await failure(call(value, EXTENSION_ROUTES.presets, { ...newPreset, prompt: "  " })))
				.message,
		).toBe("prompt: A new preset needs a prompt.");
	});

	test("refuses a command that isn't a slug, naming the field", async () => {
		const { value } = deps();
		const error = await failure(
			call(value, EXTENSION_ROUTES.presets, { ...newPreset, command: "Draft Newsletter" }),
		);
		expect(error.code).toBe("invalid");
		expect(error.message).toStartWith("command:");
	});

	test("refuses a skill hint that isn't a skill name, and a long prompt", async () => {
		const { value } = deps();
		expect(
			(
				await failure(
					call(value, EXTENSION_ROUTES.presets, { ...newPreset, skills: ["Not A Name"] }),
				)
			).message,
		).toStartWith("skills.0:");
		expect(
			(
				await failure(
					call(value, EXTENSION_ROUTES.presets, {
						...newPreset,
						prompt: "x".repeat(EXTENSION_LIMITS.presetPromptChars + 1),
					}),
				)
			).message,
		).toStartWith("prompt:");
	});

	test("an edit keeps the fields it leaves out", async () => {
		const existing = presetFixture({ tools: ["searchContent"], bundleId: "bundle-1" });
		const { value, config } = deps({ presets: [existing] });
		await call(value, EXTENSION_ROUTES.presets, { id: existing.id, enabled: false });
		expect(config.presets.rows.get(existing.id)).toEqual({
			...existing,
			enabled: false,
			updatedAt: STAMP,
		});
		await call(value, EXTENSION_ROUTES.presets, { id: existing.id, label: "Renamed" });
		expect(config.presets.rows.get(existing.id)?.label).toBe("Renamed");
		expect(config.presets.rows.get(existing.id)?.tools).toEqual(["searchContent"]);
	});

	test("an edit can keep its own command", async () => {
		const existing = presetFixture();
		const { value } = deps({ presets: [existing] });
		await call(value, EXTENSION_ROUTES.presets, { id: existing.id, command: existing.command });
	});

	test("an unknown id is not found", async () => {
		const { value } = deps();
		expect(
			(await failure(call(value, EXTENSION_ROUTES.presets, { id: "x", enabled: true }))).code,
		).toBe("not-found");
	});

	test("stops at the preset limit", async () => {
		const presets = Array.from({ length: EXTENSION_LIMITS.presets }, (_, index) =>
			presetFixture({ id: `p${index}`, command: `c${index}` }),
		);
		const { value } = deps({ presets });
		expect((await failure(call(value, EXTENSION_ROUTES.presets, newPreset))).code).toBe("invalid");
	});
});

describe("presets/delete", () => {
	test("removes the preset", async () => {
		const { value, config } = deps({ presets: [presetFixture()] });
		expect(await call(value, EXTENSION_ROUTES.presetsDelete, { id: "preset-1" })).toEqual({
			deleted: true,
		});
		expect(config.presets.rows.size).toBe(0);
		expect(
			(await failure(call(value, EXTENSION_ROUTES.presetsDelete, { id: "preset-1" }))).code,
		).toBe("not-found");
	});
});
