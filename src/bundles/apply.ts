/**
 * Installs, toggles and uninstalls bundles against the config store.
 *
 * Storage has no transaction across collections, so an install writes the
 * components first and the bundle record last. If any write fails, the
 * writes this call made are undone (new records deleted, replaced records
 * put back) and the error is rethrown. Components the new version drops are
 * removed only after the bundle record is written.
 */
import { importGitHubSkill } from "../skills/github.ts";
import { parseSkillMd } from "../skills/frontmatter.ts";
import {
	EXTENSION_LIMITS,
	isPortError,
	mcpSecretName,
	portError,
	type BundleManifest,
	type BundleRecord,
	type ConfigStore,
	type ExtensionLogger,
	type PortError,
	type RecordStore,
	type SecretPort,
} from "../types.ts";
import { contentDigest } from "./digest.ts";
import {
	planInstall,
	type Clash,
	type ComponentKind,
	type CurrentRecords,
	type InstallPlan,
	type ResolvedSkill,
} from "./plan.ts";

/** The skill parsers bundles reuse. Replaceable in tests. */
export interface SkillResolvers {
	parse: typeof parseSkillMd;
	importGitHub: typeof importGitHubSkill;
}

export interface BundleDeps {
	config: ConfigStore;
	secrets: SecretPort;
	fetch: typeof fetch;
	signal?: AbortSignal;
	now(): Date;
	newId(): string;
	log: ExtensionLogger;
	skills?: SkillResolvers;
}

const defaultResolvers: SkillResolvers = { parse: parseSkillMd, importGitHub: importGitHubSkill };

const encoder = new TextEncoder();
const byteLength = (text: string): number => encoder.encode(text).byteLength;

/** Turns each manifest skill into fields: parses inline SKILL.md, imports GitHub URLs. */
export const resolveSkills = async (
	manifest: BundleManifest,
	deps: Pick<BundleDeps, "fetch" | "signal" | "skills">,
): Promise<ResolvedSkill[]> => {
	const resolvers = deps.skills ?? defaultResolvers;
	const resolved: ResolvedSkill[] = [];
	for (const [index, entry] of (manifest.skills ?? []).entries()) {
		const where = `skills[${index}]`;
		if ("github" in entry) {
			try {
				const imported = await resolvers.importGitHub(entry.github, {
					fetch: deps.fetch,
					...(deps.signal === undefined ? {} : { signal: deps.signal }),
				});
				resolved.push({
					name: imported.name,
					description: imported.description,
					allowedTools: imported.allowedTools,
					body: imported.body,
					files: imported.files,
					sourceUrl: imported.sourceUrl,
				});
			} catch (error) {
				if (isPortError(error)) throw portError(error.code, `${where}: ${error.message}`);
				throw portError("unavailable", `${where}: the skill couldn't be imported from GitHub.`);
			}
			continue;
		}
		const parsed = resolvers.parse(entry.skillMd);
		if (!parsed.ok) throw portError("invalid", `${where}: ${parsed.message}`);
		const files = entry.files ?? [];
		const bytes = files.reduce(
			(sum, file) => sum + byteLength(file.content),
			byteLength(parsed.skill.body),
		);
		if (bytes > EXTENSION_LIMITS.skillTotalBytes) {
			throw portError(
				"invalid",
				`${where}: the skill is larger than ${Math.floor(EXTENSION_LIMITS.skillTotalBytes / 1024)} KiB.`,
			);
		}
		resolved.push({ ...parsed.skill, files, sourceUrl: null });
	}
	return resolved;
};

export const loadCurrent = async (config: ConfigStore): Promise<CurrentRecords> => {
	const [mcpServers, skills, presets, bundles] = await Promise.all([
		config.mcpServers.list(),
		config.skills.list(),
		config.presets.list(),
		config.bundles.list(),
	]);
	return { mcpServers, skills, presets, bundles };
};

/** Ids of this bundle's MCP servers that have a stored secret. */
const storedSecretIds = async (
	current: CurrentRecords,
	bundleId: string | undefined,
	secrets: SecretPort,
): Promise<Set<string>> => {
	if (bundleId === undefined) return new Set();
	const servers = current.mcpServers.filter(
		(server) => server.bundleId === bundleId && server.authHeader !== null,
	);
	const statuses = await Promise.all(
		servers.map(async (server) => ({
			id: server.id,
			set: (await secrets.status(mcpSecretName(server.id))).set,
		})),
	);
	return new Set(statuses.filter((status) => status.set).map((status) => status.id));
};

/** A plan plus the digest of the content it would write. */
export type PreparedPlan = InstallPlan & { digest: string };

/** Reads the current records, resolves skills and plans. Writes nothing. */
export const preparePlan = async (
	manifest: BundleManifest,
	source: BundleRecord["source"],
	deps: BundleDeps,
): Promise<PreparedPlan> => {
	const resolved = await resolveSkills(manifest, deps);
	const current = await loadCurrent(deps.config);
	const existing = current.bundles.find((bundle) => bundle.name === manifest.name);
	const secretIds = await storedSecretIds(current, existing?.id, deps.secrets);
	const plan = planInstall(manifest, current, resolved, {
		source,
		secretIds,
		now: deps.now().toISOString(),
		newId: deps.newId,
	});
	return { ...plan, digest: await contentDigest(manifest, resolved) };
};

const KIND_LABEL: Record<ComponentKind, string> = {
	mcpServers: "MCP server",
	skills: "skill",
	presets: "preset",
};

/** Pure: a refusal message for clashes, naming each one. */
export const clashMessage = (clashes: readonly Clash[]): string => {
	const parts = clashes
		.slice(0, 10)
		.map((clash) =>
			clash.reason === "taken"
				? `${KIND_LABEL[clash.kind]} ${clash.name} already exists outside this bundle`
				: `${KIND_LABEL[clash.kind]} ${clash.name} appears twice`,
		);
	return `The bundle can't be installed: ${parts.join("; ")}.`;
};

type Undo = () => Promise<unknown>;

const writeAll = async <T extends { id: string }>(
	store: RecordStore<T>,
	records: readonly T[],
	undo: Undo[],
): Promise<void> => {
	for (const record of records) {
		const before = await store.get(record.id);
		await store.put(record);
		undo.push(() => (before === null ? store.delete(record.id) : store.put(before)));
	}
};

const asPortError = (error: unknown): PortError =>
	isPortError(error)
		? error
		: portError("unavailable", "The bundle couldn't be installed. Nothing was changed.");

/** Writes the plan. Refuses clashes and problems. Returns the stored bundle record. */
export const applyInstall = async (
	plan: InstallPlan,
	deps: Pick<BundleDeps, "config" | "secrets" | "log">,
): Promise<BundleRecord> => {
	if (plan.clashes.length > 0) throw portError("conflict", clashMessage(plan.clashes));
	if (plan.problems.length > 0) {
		throw portError("invalid", `The bundle isn't valid: ${plan.problems.slice(0, 5).join("; ")}.`);
	}
	const { config } = deps;
	// Keys given for another host or header go first, before any record points
	// a server somewhere new. A failure here stops the install.
	for (const key of plan.keysDropped) {
		try {
			await deps.secrets.delete(mcpSecretName(key.id));
		} catch (error) {
			deps.log.warn("bundles.install.key-drop-failed", {
				server: key.name,
				code: isPortError(error) ? error.code : "error",
			});
			throw asPortError(error);
		}
	}
	const undo: Undo[] = [];
	let stored: BundleRecord;
	try {
		await writeAll(
			config.mcpServers,
			[...plan.creates.mcpServers, ...plan.replaces.mcpServers],
			undo,
		);
		await writeAll(config.skills, [...plan.creates.skills, ...plan.replaces.skills], undo);
		await writeAll(config.presets, [...plan.creates.presets, ...plan.replaces.presets], undo);
		const before = await config.bundles.get(plan.bundle.id);
		stored = await config.bundles.put(plan.bundle);
		undo.push(() =>
			before === null ? config.bundles.delete(plan.bundle.id) : config.bundles.put(before),
		);
	} catch (error) {
		let failed = 0;
		for (const step of undo.toReversed()) {
			await step().catch(() => {
				failed++;
			});
		}
		deps.log.warn("bundles.install.rolled-back", {
			bundle: plan.bundle.name,
			code: isPortError(error) ? error.code : "error",
			undoFailures: failed,
		});
		throw asPortError(error);
	}
	await removeComponents(plan.removes, deps);
	return stored;
};

/** Deletes records and their MCP secrets. Returns how many deletions failed. */
const removeComponents = async (
	removes: {
		mcpServers: readonly { id: string }[];
		skills: readonly { id: string }[];
		presets: readonly { id: string }[];
	},
	deps: Pick<BundleDeps, "config" | "secrets" | "log">,
): Promise<number> => {
	let failed = 0;
	const attempt = async (event: string, step: () => Promise<unknown>) => {
		try {
			await step();
		} catch (error) {
			failed++;
			deps.log.warn(event, { code: isPortError(error) ? error.code : "error" });
		}
	};
	for (const { id } of removes.mcpServers) {
		await attempt("bundles.remove.mcp-server", () => deps.config.mcpServers.delete(id));
		await attempt("bundles.remove.mcp-secret", () => deps.secrets.delete(mcpSecretName(id)));
	}
	for (const { id } of removes.skills) {
		await attempt("bundles.remove.skill", () => deps.config.skills.delete(id));
	}
	for (const { id } of removes.presets) {
		await attempt("bundles.remove.preset", () => deps.config.presets.delete(id));
	}
	return failed;
};

const getBundle = async (config: ConfigStore, id: string): Promise<BundleRecord> => {
	const record = await config.bundles.get(id);
	if (record === null) throw portError("not-found", "That bundle isn't installed.");
	return record;
};

/** Flips only the bundle record; its components follow through isActive. */
export const toggleBundle = async (
	id: string,
	enabled: boolean,
	deps: Pick<BundleDeps, "config" | "now">,
): Promise<BundleRecord> => {
	const record = await getBundle(deps.config, id);
	return deps.config.bundles.put({ ...record, enabled, updatedAt: deps.now().toISOString() });
};

/**
 * Deletes the bundle's components, their MCP secrets, then the bundle record.
 * Components are found both through the record and by their bundleId. If any
 * deletion fails the record stays, so the admin can try again.
 */
export const uninstallBundle = async (
	id: string,
	deps: Pick<BundleDeps, "config" | "secrets" | "log">,
): Promise<{ id: string }> => {
	const { config } = deps;
	const record = await getBundle(config, id);
	const ids = async <T extends { id: string }>(
		store: RecordStore<T>,
		listed: readonly string[],
	) => {
		const tagged = await store.list({ bundleId: id });
		return [...new Set([...listed, ...tagged.map((row) => row.id)])].map((rowId) => ({
			id: rowId,
		}));
	};
	const failed = await removeComponents(
		{
			mcpServers: await ids(config.mcpServers, record.components.mcpServers),
			skills: await ids(config.skills, record.components.skills),
			presets: await ids(config.presets, record.components.presets),
		},
		deps,
	);
	if (failed > 0) {
		throw portError("unavailable", "Some parts of the bundle couldn't be removed. Try again.");
	}
	await config.bundles.delete(id);
	return { id };
};
