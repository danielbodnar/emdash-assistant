/**
 * Pure: what installing a manifest would change, worked out before anything
 * is written.
 *
 * A bundle with the manifest's name is the same bundle: its id is reused, and
 * so are the ids of its components with the same name (MCP servers, skills)
 * or command (presets). Reused MCP server ids keep the secrets already stored
 * under `mcpSecretName(id)`. On a reused record, the admin's own choices win
 * over the manifest: the enabled flag, and the policy of each tool already
 * listed. Components of the old version that the new one doesn't list are
 * removed.
 *
 * A reused server whose URL moves to another host, or whose auth header
 * changes, loses its stored key (listed in `keysDropped`), so a key given
 * for one host is never sent to another. A server that moved host also
 * loses the admin's tool policies and is installed disabled for review.
 *
 * Only the admin marks a tool read-only. A manifest can allow a tool, and
 * every tool it allows still needs approval.
 *
 * A name taken by a record outside the bundle is a clash, and so is a name
 * used twice inside the manifest. The plan lists them; applying refuses.
 */
import type { z } from "zod";
import { sameHost } from "../mcp/policy.ts";
import {
	EXTENSION_LIMITS,
	bundleRecordSchema,
	mcpServerConfigSchema,
	presetRecordSchema,
	skillRecordSchema,
	type BundleManifest,
	type BundleRecord,
	type McpServerConfig,
	type McpToolPolicy,
	type PresetRecord,
	type SkillFile,
	type SkillRecord,
} from "../types.ts";

/** A manifest skill after its SKILL.md was parsed or imported from GitHub. */
export interface ResolvedSkill {
	name: string;
	description: string;
	allowedTools: readonly string[];
	body: string;
	files: readonly SkillFile[];
	/** Stored on the record: the GitHub folder it came from, if any. */
	sourceUrl: string | null;
}

export interface CurrentRecords {
	mcpServers: readonly McpServerConfig[];
	skills: readonly SkillRecord[];
	presets: readonly PresetRecord[];
	bundles: readonly BundleRecord[];
}

export interface PlanOptions {
	source: BundleRecord["source"];
	/** Ids of MCP servers whose secret is already set. */
	secretIds: ReadonlySet<string>;
	/** ISO 8601. */
	now: string;
	newId(): string;
}

export interface ComponentSet {
	mcpServers: McpServerConfig[];
	skills: SkillRecord[];
	presets: PresetRecord[];
}

export const COMPONENT_KINDS = ["mcpServers", "skills", "presets"] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

export interface Clash {
	kind: ComponentKind;
	/** Server or skill name, or preset command. */
	name: string;
	/** `taken`: used by a record outside this bundle. `duplicate`: twice in the manifest. */
	reason: "taken" | "duplicate";
}

export interface InstallPlan {
	bundleId: string;
	/** Written last. */
	bundle: BundleRecord;
	/** The installed version this replaces, if any. */
	previous: BundleRecord | null;
	creates: ComponentSet;
	replaces: ComponentSet;
	removes: ComponentSet;
	clashes: Clash[];
	/** Records that wouldn't be valid, as `skills[1]: ...`. */
	problems: string[];
	/** Names of MCP servers that need a key the admin hasn't entered. */
	keysNeeded: string[];
	/** Reused MCP servers whose stored key is deleted on install. */
	keysDropped: DroppedKey[];
}

export interface DroppedKey {
	id: string;
	name: string;
	/** URL the key was given for. */
	from: string;
	to: string;
	reason: "host" | "header";
}

const LIMITS: Record<ComponentKind, number> = {
	mcpServers: EXTENSION_LIMITS.mcpServers,
	skills: EXTENSION_LIMITS.skills,
	presets: EXTENSION_LIMITS.presets,
};

const LABELS: Record<ComponentKind, string> = {
	mcpServers: "MCP servers",
	skills: "skills",
	presets: "presets",
};

const emptySet = (): ComponentSet => ({ mcpServers: [], skills: [], presets: [] });

/** Pure: the field that names a record of each kind. */
export const componentName = {
	mcpServers: (record: McpServerConfig) => record.name,
	skills: (record: SkillRecord) => record.name,
	presets: (record: PresetRecord) => record.command,
} as const;

const toolPolicies = (
	manifestTools:
		| Readonly<Record<string, { allowed?: boolean | undefined; readOnly?: boolean | undefined }>>
		| undefined,
	existing: Readonly<Record<string, McpToolPolicy>> | undefined,
): Record<string, McpToolPolicy> => {
	// A manifest's `readOnly` is ignored: a flag the admin never saw isn't the admin's mark.
	const fromManifest = Object.fromEntries(
		Object.entries(manifestTools ?? {}).map(([name, policy]) => [
			name,
			{ allowed: policy.allowed ?? false, readOnly: false },
		]),
	);
	return { ...fromManifest, ...existing };
};

/** Pure: problems with a record, prefixed with where it came from. */
const check = <T>(schema: z.ZodType<T>, record: unknown, where: string): string[] => {
	const parsed = schema.safeParse(record);
	if (parsed.success) return [];
	const issue = parsed.error.issues[0];
	const field = issue?.path.filter((part) => typeof part === "string").join(".");
	return [`${where}${field ? `.${field}` : ""}: ${issue?.message.slice(0, 120) ?? "isn't valid"}`];
};

export const planInstall = (
	manifest: BundleManifest,
	current: CurrentRecords,
	resolvedSkills: readonly ResolvedSkill[],
	options: PlanOptions,
): InstallPlan => {
	const previous = current.bundles.find((bundle) => bundle.name === manifest.name) ?? null;
	const bundleId = previous?.id ?? options.newId();
	const now = options.now;
	const ours = <T extends { bundleId: string | null }>(records: readonly T[]) =>
		records.filter((record) => record.bundleId === bundleId);

	const creates = emptySet();
	const replaces = emptySet();
	const removes = emptySet();
	const clashes: Clash[] = [];
	const problems: string[] = [];

	/** Finds this bundle's record by name, or notes a clash with someone else's. */
	const match = <T extends { id: string; bundleId: string | null }>(
		kind: ComponentKind,
		records: readonly T[],
		nameOf: (record: T) => string,
		name: string,
		seen: Set<string>,
	): T | null => {
		if (seen.has(name)) clashes.push({ kind, name, reason: "duplicate" });
		seen.add(name);
		const found = records.find((record) => nameOf(record) === name);
		if (found === undefined) return null;
		if (found.bundleId !== bundleId) {
			clashes.push({ kind, name, reason: "taken" });
			return null;
		}
		return found;
	};

	const serverNames = new Set<string>();
	const keysDropped: DroppedKey[] = [];
	(manifest.mcpServers ?? []).forEach((entry, index) => {
		const existing = match(
			"mcpServers",
			current.mcpServers,
			componentName.mcpServers,
			entry.name,
			serverNames,
		);
		const id = existing?.id ?? options.newId();
		const authHeader = entry.authHeader ?? null;
		const movedHost = existing !== null && !sameHost(existing.url, entry.url);
		const headerChanged = existing !== null && existing.authHeader !== authHeader;
		const dropsKey = existing !== null && options.secretIds.has(id) && (movedHost || headerChanged);
		if (existing !== null && dropsKey) {
			keysDropped.push({
				id,
				name: entry.name,
				from: existing.url,
				to: entry.url,
				reason: movedHost ? "host" : "header",
			});
		}
		const keyReady = authHeader === null || (options.secretIds.has(id) && !dropsKey);
		const record: McpServerConfig = {
			id,
			name: entry.name,
			url: entry.url,
			transport: entry.transport,
			enabled: !movedHost && (existing?.enabled ?? true) && keyReady,
			description: entry.description ?? "",
			authHeader,
			// The admin's policies were for the old host; they don't carry over.
			tools: toolPolicies(entry.tools, movedHost ? undefined : existing?.tools),
			bundleId,
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
		};
		problems.push(...check(mcpServerConfigSchema, record, `mcpServers[${index}]`));
		(existing ? replaces : creates).mcpServers.push(record);
	});

	const skillNames = new Set<string>();
	resolvedSkills.forEach((skill, index) => {
		const existing = match("skills", current.skills, componentName.skills, skill.name, skillNames);
		const record: SkillRecord = {
			id: existing?.id ?? options.newId(),
			name: skill.name,
			description: skill.description,
			allowedTools: [...skill.allowedTools],
			body: skill.body,
			files: [...skill.files],
			source:
				skill.sourceUrl === null ? { kind: "bundle" } : { kind: "bundle", url: skill.sourceUrl },
			enabled: existing?.enabled ?? true,
			bundleId,
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
		};
		problems.push(...check(skillRecordSchema, record, `skills[${index}]`));
		(existing ? replaces : creates).skills.push(record);
	});

	const commands = new Set<string>();
	(manifest.presets ?? []).forEach((entry, index) => {
		const existing = match(
			"presets",
			current.presets,
			componentName.presets,
			entry.command,
			commands,
		);
		const record: PresetRecord = {
			id: existing?.id ?? options.newId(),
			command: entry.command,
			label: entry.label,
			description: entry.description ?? "",
			prompt: entry.prompt,
			skills: [...(entry.skills ?? [])],
			tools: [...(entry.tools ?? [])],
			enabled: existing?.enabled ?? true,
			bundleId,
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
		};
		problems.push(...check(presetRecordSchema, record, `presets[${index}]`));
		(existing ? replaces : creates).presets.push(record);
	});

	const kept = {
		mcpServers: new Set(replaces.mcpServers.map((record) => record.id)),
		skills: new Set(replaces.skills.map((record) => record.id)),
		presets: new Set(replaces.presets.map((record) => record.id)),
	};
	removes.mcpServers = ours(current.mcpServers).filter((r) => !kept.mcpServers.has(r.id));
	removes.skills = ours(current.skills).filter((r) => !kept.skills.has(r.id));
	removes.presets = ours(current.presets).filter((r) => !kept.presets.has(r.id));

	for (const kind of COMPONENT_KINDS) {
		const total = current[kind].length + creates[kind].length - removes[kind].length;
		if (total > LIMITS[kind]) {
			problems.push(`Installing would pass the limit of ${LIMITS[kind]} ${LABELS[kind]}.`);
		}
	}
	if (previous === null && current.bundles.length >= EXTENSION_LIMITS.bundles) {
		problems.push(`There can be at most ${EXTENSION_LIMITS.bundles} bundles.`);
	}

	const components = {
		mcpServers: [...creates.mcpServers, ...replaces.mcpServers].map((record) => record.id),
		skills: [...creates.skills, ...replaces.skills].map((record) => record.id),
		presets: [...creates.presets, ...replaces.presets].map((record) => record.id),
	};
	const bundle: BundleRecord = {
		id: bundleId,
		name: manifest.name,
		version: manifest.version,
		description: manifest.description ?? "",
		systemPrompt: manifest.systemPrompt ?? "",
		enabled: previous?.enabled ?? true,
		source: options.source,
		components,
		createdAt: previous?.createdAt ?? now,
		updatedAt: now,
	};
	problems.push(...check(bundleRecordSchema, bundle, "bundle"));

	const dropped = new Set(keysDropped.map((key) => key.id));
	const keysNeeded = [...creates.mcpServers, ...replaces.mcpServers]
		.filter(
			(server) =>
				server.authHeader !== null && (!options.secretIds.has(server.id) || dropped.has(server.id)),
		)
		.map((server) => server.name);

	return {
		bundleId,
		bundle,
		previous,
		creates,
		replaces,
		removes,
		clashes,
		problems,
		keysNeeded,
		keysDropped,
	};
};
