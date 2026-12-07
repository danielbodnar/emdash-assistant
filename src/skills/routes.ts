/**
 * Skills settings routes. All of them need plugins:manage, which the route
 * adapter checks.
 *
 * - GET `skills`: every skill as a SkillSummary, by name.
 * - POST `skills` `{ id?, skillMd?, enabled? }`: add a pasted skill, or edit
 *   one. Editing keeps the skill's files, source and bundle. `{ id, enabled }`
 *   alone toggles it.
 * - POST `skills/get` `{ id }`: the full record.
 * - POST `skills/delete` `{ id }`.
 * - POST `skills/import` `{ url }`: import from GitHub. Answers
 *   `{ skill, skipped }`.
 */
import { z } from "zod";
import {
	EXTENSION_LIMITS,
	EXTENSION_ROUTES,
	portError,
	skillRecordSchema,
	type ExtensionRouteDeps,
	type ExtensionRoutes,
	type SkillRecord,
} from "../types.ts";
import { bySkillName, skillBytes, skillSummary } from "./files.ts";
import { parseSkillMd } from "./frontmatter.ts";
import { importGitHubSkill } from "./github.ts";
import { issueMessage, parseInput } from "./input.ts";

const id = z.string().trim().min(1).max(64);
const idInput = z.object({ id });

const upsertInput = z
	.object({
		id: id.optional(),
		skillMd: z
			.string()
			.max(EXTENSION_LIMITS.skillFileBytes * 2)
			.optional(),
		enabled: z.boolean().optional(),
	})
	.refine((input) => input.id !== undefined || input.skillMd !== undefined, {
		message: "Paste a SKILL.md.",
		path: ["skillMd"],
	});

const importInput = z.object({ url: z.string().trim().min(1).max(2048) });

/** What an edit keeps from the stored skill, or a new skill starts with. */
type PastedBase = Omit<SkillRecord, "name" | "description" | "allowedTools" | "body">;

const notFound = () => portError("not-found", "That skill doesn't exist.");

const kib = (bytes: number): string => `${bytes / 1024} KiB`;

/** Refuses a name another skill uses, with a message that names it. */
const checkName = async (deps: ExtensionRouteDeps, name: string, ownId: string | null) => {
	const clash = (await deps.config.skills.list()).find(
		(skill) => skill.name === name && skill.id !== ownId,
	);
	if (clash !== undefined) {
		throw portError("conflict", `A skill named ${name} already exists.`);
	}
};

/** Validates the whole record and its size, then stores it. */
const store = async (deps: ExtensionRouteDeps, record: SkillRecord): Promise<SkillRecord> => {
	if (skillBytes(record) > EXTENSION_LIMITS.skillTotalBytes) {
		throw portError(
			"invalid",
			`A skill's text and files can hold at most ${kib(EXTENSION_LIMITS.skillTotalBytes)} in total.`,
		);
	}
	const parsed = skillRecordSchema.safeParse(record);
	if (!parsed.success) throw portError("invalid", issueMessage(parsed.error));
	return deps.config.skills.put(parsed.data);
};

const upsert = async (deps: ExtensionRouteDeps, input: unknown) => {
	const request = parseInput(upsertInput, input);
	const existing = request.id === undefined ? null : await deps.config.skills.get(request.id);
	if (request.id !== undefined && existing === null) throw notFound();

	const stamp = deps.now().toISOString();

	let record: SkillRecord | null = existing;
	if (request.skillMd !== undefined) {
		const parsed = parseSkillMd(request.skillMd);
		if (!parsed.ok) throw portError("invalid", parsed.message);
		await checkName(deps, parsed.skill.name, existing?.id ?? null);
		const kept: PastedBase = existing ?? {
			id: deps.newId(),
			files: [],
			source: { kind: "paste" },
			enabled: true,
			bundleId: null,
			createdAt: stamp,
			updatedAt: stamp,
		};
		record = {
			...kept,
			name: parsed.skill.name,
			description: parsed.skill.description,
			allowedTools: [...parsed.skill.allowedTools],
			body: parsed.skill.body,
		};
	}
	if (record === null) throw notFound();
	return skillSummary(
		await store(deps, { ...record, enabled: request.enabled ?? record.enabled, updatedAt: stamp }),
	);
};

const importSkill = async (deps: ExtensionRouteDeps, input: unknown) => {
	const { url } = parseInput(importInput, input);
	const imported = await importGitHubSkill(url, { fetch: deps.fetch });
	await checkName(deps, imported.name, null);
	const stamp = deps.now().toISOString();
	const skill = await store(deps, {
		id: deps.newId(),
		name: imported.name,
		description: imported.description,
		allowedTools: [...imported.allowedTools],
		body: imported.body,
		files: [...imported.files],
		source: { kind: "github", url: imported.sourceUrl },
		enabled: true,
		bundleId: null,
		createdAt: stamp,
		updatedAt: stamp,
	});
	return { skill, skipped: imported.skipped };
};

export const skillRoutes: ExtensionRoutes = {
	[EXTENSION_ROUTES.skills]: {
		methods: ["GET", "POST"],
		handler: async (deps, input, method) => {
			if (method === "POST") return upsert(deps, input);
			const skills = await deps.config.skills.list();
			return skills.toSorted(bySkillName).map(skillSummary);
		},
	},
	[EXTENSION_ROUTES.skillsGet]: {
		methods: ["POST"],
		handler: async (deps, input) => {
			const record = await deps.config.skills.get(parseInput(idInput, input).id);
			if (record === null) throw notFound();
			return record;
		},
	},
	[EXTENSION_ROUTES.skillsDelete]: {
		methods: ["POST"],
		handler: async (deps, input) => {
			const deleted = await deps.config.skills.delete(parseInput(idInput, input).id);
			if (!deleted) throw notFound();
			return { deleted };
		},
	},
	[EXTENSION_ROUTES.skillsImport]: {
		methods: ["POST"],
		handler: importSkill,
	},
};
