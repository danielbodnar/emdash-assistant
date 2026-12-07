/**
 * Presets settings routes. All of them need plugins:manage, which the route
 * adapter checks. Editors get active presets through ChatStatus instead.
 *
 * - GET `presets`: every preset record, by command.
 * - POST `presets` `{ id?, command, label, description?, prompt, skills?,
 *   tools?, enabled? }`: add a preset, or edit one. Fields left out of an
 *   edit keep their stored values, so `{ id, enabled }` toggles it. A leading
 *   "/" on the command is dropped.
 * - POST `presets/delete` `{ id }`.
 */
import { z } from "zod";
import {
	EXTENSION_ROUTES,
	portError,
	presetRecordSchema,
	type ExtensionRouteDeps,
	type ExtensionRoutes,
	type PresetRecord,
} from "../types.ts";
import { issueMessage, parseInput } from "../skills/input.ts";
import { byCommand } from "./summary.ts";

const id = z.string().trim().min(1).max(64);

const upsertInput = z.object({
	id: id.optional(),
	command: z
		.string()
		.max(64)
		.transform((value) => value.trim().replace(/^\//, ""))
		.optional(),
	label: z.string().max(200).optional(),
	description: z.string().max(1000).optional(),
	prompt: z.string().max(20_000).optional(),
	skills: z.array(z.string().max(200)).max(64).optional(),
	tools: z.array(z.string().max(200)).max(64).optional(),
	enabled: z.boolean().optional(),
});
type UpsertInput = z.output<typeof upsertInput>;

const EDITABLE = [
	"command",
	"label",
	"description",
	"prompt",
	"skills",
	"tools",
	"enabled",
] as const satisfies readonly (keyof UpsertInput & keyof PresetRecord)[];

const notFound = () => portError("not-found", "That preset doesn't exist.");

/** Pure: the fields an admin sent, without the ones left out. */
const sentFields = (input: UpsertInput): Partial<PresetRecord> =>
	Object.fromEntries(
		EDITABLE.filter((key) => input[key] !== undefined).map((key) => [key, input[key]]),
	) as Partial<PresetRecord>;

const upsert = async (deps: ExtensionRouteDeps, input: unknown): Promise<PresetRecord> => {
	const request = parseInput(upsertInput, input);
	const existing = request.id === undefined ? null : await deps.config.presets.get(request.id);
	if (request.id !== undefined && existing === null) throw notFound();
	if (existing === null) {
		for (const field of ["command", "label", "prompt"] as const) {
			if ((request[field] ?? "").trim() === "") {
				throw portError("invalid", `${field}: A new preset needs a ${field}.`);
			}
		}
	}

	const stamp = deps.now().toISOString();
	const candidate = {
		...(existing ?? { id: deps.newId(), bundleId: null, createdAt: stamp }),
		...sentFields(request),
		updatedAt: stamp,
	};
	const parsed = presetRecordSchema.safeParse(candidate);
	if (!parsed.success) throw portError("invalid", issueMessage(parsed.error));
	const record = parsed.data;

	const clash = (await deps.config.presets.list()).find(
		(preset) => preset.command === record.command && preset.id !== record.id,
	);
	if (clash !== undefined) {
		throw portError("conflict", `Another preset already uses /${record.command}.`);
	}
	return deps.config.presets.put(record);
};

export const presetRoutes: ExtensionRoutes = {
	[EXTENSION_ROUTES.presets]: {
		methods: ["GET", "POST"],
		handler: async (deps, input, method) => {
			if (method === "POST") return upsert(deps, input);
			return (await deps.config.presets.list()).toSorted(byCommand);
		},
	},
	[EXTENSION_ROUTES.presetsDelete]: {
		methods: ["POST"],
		handler: async (deps, input) => {
			const deleted = await deps.config.presets.delete(parseInput(z.object({ id }), input).id);
			if (!deleted) throw notFound();
			return { deleted };
		},
	},
};
