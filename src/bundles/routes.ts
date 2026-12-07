/**
 * Bundles settings routes. Every route needs plugins:manage; the adapter in
 * settings/extension-routes.ts checks it. Preview and install take the same
 * input, `{ url }` or `{ manifest }`; preview writes nothing.
 */
import { z } from "zod";
import {
	EXTENSION_LIMITS,
	EXTENSION_ROUTES,
	mcpSecretName,
	portError,
	type BundleRecord,
	type BundleManifest,
	type ExtensionRouteDeps,
	type ExtensionRoutes,
} from "../types.ts";
import {
	applyInstall,
	preparePlan,
	toggleBundle,
	uninstallBundle,
	type BundleDeps,
	type SkillResolvers,
} from "./apply.ts";
import { fetchManifest } from "./fetch.ts";
import { parseManifest } from "./manifest.ts";
import { bundleView, summarizePlan, type BundleView } from "./view.ts";
import { DIGEST_PATTERN } from "./digest.ts";

const urlInput = { url: z.string().trim().min(1).max(2048) };
const manifestInput = {
	manifest: z.string().min(1).max(EXTENSION_LIMITS.bundleManifestBytes),
};

export const bundleSourceInputSchema = z.union([
	z.strictObject(urlInput),
	z.strictObject(manifestInput),
]);
export type BundleSourceInput = z.output<typeof bundleSourceInputSchema>;

/** Install takes the preview's source plus the digest the preview returned. */
const digestInput = { digest: z.string().regex(DIGEST_PATTERN) };
export const bundleInstallInputSchema = z.union([
	z.strictObject({ ...urlInput, ...digestInput }),
	z.strictObject({ ...manifestInput, ...digestInput }),
]);
export type BundleInstallInput = z.output<typeof bundleInstallInputSchema>;

export const CHANGED_MESSAGE =
	"The bundle changed after the preview, so nothing was installed. Preview it again.";

const INSTALL_MESSAGE = "Send the manifest URL or JSON, and the digest from its preview.";

const sourceOf = (input: BundleInstallInput): BundleSourceInput =>
	"url" in input ? { url: input.url } : { manifest: input.manifest };

const idSchema = z.string().min(1).max(64);
const toggleInputSchema = z.object({ id: idSchema, enabled: z.boolean() });
const uninstallInputSchema = z.object({ id: idSchema });

const parseInput = <T>(schema: z.ZodType<T>, input: unknown, message: string): T => {
	const parsed = schema.safeParse(input);
	if (!parsed.success) throw portError("invalid", message);
	return parsed.data;
};

const SOURCE_MESSAGE = "Send a manifest URL or the manifest JSON.";

/** Reads the manifest from the URL or the pasted text. Throws PortError. */
export const loadManifest = async (
	input: BundleSourceInput,
	deps: Pick<BundleDeps, "fetch" | "signal">,
): Promise<{ manifest: BundleManifest; source: BundleRecord["source"] }> => {
	if ("url" in input) {
		const fetched = await fetchManifest(input.url, deps);
		if (!fetched.ok) throw portError("invalid", fetched.message);
		return { manifest: fetched.manifest, source: { kind: "url", url: input.url } };
	}
	const parsed = parseManifest(input.manifest);
	if (!parsed.ok) throw portError("invalid", parsed.message);
	return { manifest: parsed.manifest, source: { kind: "paste" } };
};

/** Bundle operations from route deps. `skills` replaces the skill parsers in tests. */
export const bundleDeps = (deps: ExtensionRouteDeps, skills?: SkillResolvers): BundleDeps => ({
	config: deps.config,
	secrets: deps.secrets,
	fetch: deps.fetch,
	now: () => deps.now(),
	newId: () => deps.newId(),
	log: deps.log,
	...(skills === undefined ? {} : { skills }),
});

const byBundle = <T extends { bundleId: string | null }>(rows: readonly T[], id: string) =>
	rows.filter((row) => row.bundleId === id);

/** Every bundle with its component names and the MCP servers missing a key. */
export const listBundles = async (deps: BundleDeps): Promise<BundleView[]> => {
	const [bundles, servers, skills, presets] = await Promise.all([
		deps.config.bundles.list(),
		deps.config.mcpServers.list(),
		deps.config.skills.list(),
		deps.config.presets.list(),
	]);
	const keyed = servers.filter((server) => server.bundleId !== null && server.authHeader !== null);
	const statuses = await Promise.all(
		keyed.map(
			async (server) =>
				[server.id, (await deps.secrets.status(mcpSecretName(server.id))).set] as const,
		),
	);
	const set = new Map(statuses);
	return bundles
		.map((bundle) =>
			bundleView(
				bundle,
				{
					mcpServers: byBundle(servers, bundle.id),
					skills: byBundle(skills, bundle.id),
					presets: byBundle(presets, bundle.id),
				},
				(id) => set.get(id) === true,
			),
		)
		.toSorted((a, b) => a.name.localeCompare(b.name));
};

/** The bundles route map. `skills` replaces the skill parsers in tests. */
export const createBundleRoutes = (skills?: SkillResolvers): ExtensionRoutes => ({
	[EXTENSION_ROUTES.bundles]: {
		methods: ["GET"],
		handler: async (deps) => listBundles(bundleDeps(deps, skills)),
	},
	[EXTENSION_ROUTES.bundlesPreview]: {
		methods: ["POST"],
		handler: async (deps, input) => {
			const ops = bundleDeps(deps, skills);
			const { manifest, source } = await loadManifest(
				parseInput(bundleSourceInputSchema, input, SOURCE_MESSAGE),
				ops,
			);
			return summarizePlan(await preparePlan(manifest, source, ops));
		},
	},
	[EXTENSION_ROUTES.bundlesInstall]: {
		methods: ["POST"],
		handler: async (deps, input) => {
			const ops = bundleDeps(deps, skills);
			const request = parseInput(bundleInstallInputSchema, input, INSTALL_MESSAGE);
			const { manifest, source } = await loadManifest(sourceOf(request), ops);
			const plan = await preparePlan(manifest, source, ops);
			if (plan.digest !== request.digest) {
				deps.log.warn("bundles.install.changed", { bundle: plan.bundle.name });
				throw portError("conflict", CHANGED_MESSAGE);
			}
			return applyInstall(plan, ops);
		},
	},
	[EXTENSION_ROUTES.bundlesToggle]: {
		methods: ["POST"],
		handler: async (deps, input) => {
			const { id, enabled } = parseInput(toggleInputSchema, input, "Send a bundle id and enabled.");
			return toggleBundle(id, enabled, bundleDeps(deps, skills));
		},
	},
	[EXTENSION_ROUTES.bundlesUninstall]: {
		methods: ["POST"],
		handler: async (deps, input) => {
			const { id } = parseInput(uninstallInputSchema, input, "Send a bundle id.");
			return uninstallBundle(id, bundleDeps(deps, skills));
		},
	},
});

export const bundleRoutes: ExtensionRoutes = createBundleRoutes();
