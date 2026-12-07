/**
 * Pure: what the bundles routes send to the admin, and the schemas the admin
 * parses them with. Nothing here carries a secret: MCP keys appear only as
 * the names of servers still missing one.
 */
import { z } from "zod";
import {
	bundleRecordSchema,
	type BundleRecord,
	type McpServerConfig,
	type McpToolPolicy,
} from "../types.ts";
import type { InstallPlan } from "./plan.ts";

const names = z.array(z.string().max(128));

export const nameSetSchema = z.object({
	mcpServers: names,
	skills: names,
	presets: names,
});
export type NameSet = z.output<typeof nameSetSchema>;

export const bundleViewSchema = bundleRecordSchema.extend({
	/** Component names, by kind. */
	componentNames: nameSetSchema,
	/** MCP servers in this bundle that need a key nobody has entered. */
	missingKeys: names,
});
export type BundleView = z.output<typeof bundleViewSchema>;

export const bundleListSchema = z.array(bundleViewSchema);

export const clashSchema = z.object({
	kind: z.enum(["mcpServers", "skills", "presets"]),
	name: z.string().max(128),
	reason: z.enum(["taken", "duplicate"]),
});

/** One MCP server the install would write, as the admin reviews it. */
export const serverPreviewSchema = z.object({
	name: z.string().max(128),
	url: z.string().max(2048),
	/** The URL it has now, when an upgrade changes it. */
	previousUrl: z.string().max(2048).nullable(),
	authHeader: z.string().max(64).nullable(),
	/** Installed enabled. */
	enabled: z.boolean(),
	/** Tools the chat may offer; every one needs approval until the admin marks it read-only. */
	allowedTools: names,
	/** Tools the admin already marked read-only, kept from the installed version. */
	readOnlyTools: names,
	/** The stored key is deleted because the host or the header changed. */
	keyDropped: z.boolean(),
});
export type ServerPreview = z.output<typeof serverPreviewSchema>;

export const planSummarySchema = z.object({
	name: z.string(),
	version: z.string(),
	description: z.string(),
	hasSystemPrompt: z.boolean(),
	/** The full system prompt text the bundle adds. */
	systemPrompt: z.string(),
	/** Version installed now, when this is an upgrade or reinstall. */
	previousVersion: z.string().nullable(),
	creates: nameSetSchema,
	replaces: nameSetSchema,
	removes: nameSetSchema,
	/** Every MCP server the install writes, with its URL and tools. */
	servers: z.array(serverPreviewSchema),
	clashes: z.array(clashSchema),
	problems: z.array(z.string()),
	keysNeeded: names,
	/** Binds the install to this preview's content. Sent back with the install. */
	digest: z.string(),
});
export type PlanSummary = z.output<typeof planSummarySchema>;

export const uninstallResultSchema = z.object({ id: z.string() });

const set = (components: InstallPlan["creates"]): NameSet => ({
	mcpServers: components.mcpServers.map((record) => record.name),
	skills: components.skills.map((record) => record.name),
	presets: components.presets.map((record) => record.command),
});

const toolNames = (server: McpServerConfig, pick: (policy: McpToolPolicy) => boolean) =>
	Object.entries(server.tools)
		.filter(([, policy]) => policy.allowed && pick(policy))
		.map(([name]) => name);

/** Pure: each server the plan writes, with what changed. */
const serverPreviews = (plan: InstallPlan): ServerPreview[] => {
	const dropped = new Map(plan.keysDropped.map((key) => [key.id, key]));
	return [...plan.creates.mcpServers, ...plan.replaces.mcpServers].map((server) => {
		const key = dropped.get(server.id);
		return {
			name: server.name,
			url: server.url,
			previousUrl: key && key.from !== server.url ? key.from : null,
			authHeader: server.authHeader,
			enabled: server.enabled,
			allowedTools: toolNames(server, () => true),
			readOnlyTools: toolNames(server, (policy) => policy.readOnly),
			keyDropped: key !== undefined,
		};
	});
};

/** Pure: a plan as the preview shows it: names, server URLs and tools, the prompt. */
export const summarizePlan = (plan: InstallPlan & { digest: string }): PlanSummary => {
	return {
		name: plan.bundle.name,
		version: plan.bundle.version,
		description: plan.bundle.description,
		hasSystemPrompt: plan.bundle.systemPrompt.trim() !== "",
		systemPrompt: plan.bundle.systemPrompt,
		previousVersion: plan.previous?.version ?? null,
		creates: set(plan.creates),
		replaces: set(plan.replaces),
		removes: set(plan.removes),
		servers: serverPreviews(plan),
		clashes: plan.clashes,
		problems: plan.problems,
		keysNeeded: plan.keysNeeded,
		digest: plan.digest,
	};
};

/** Pure: a bundle with its component names and the MCP servers missing a key. */
export const bundleView = (
	bundle: BundleRecord,
	components: {
		mcpServers: readonly McpServerConfig[];
		skills: readonly { name: string }[];
		presets: readonly { command: string }[];
	},
	secretSet: (serverId: string) => boolean,
): BundleView => ({
	...bundle,
	componentNames: {
		mcpServers: components.mcpServers.map((server) => server.name),
		skills: components.skills.map((skill) => skill.name),
		presets: components.presets.map((preset) => preset.command),
	},
	missingKeys: components.mcpServers
		.filter((server) => server.authHeader !== null && !secretSet(server.id))
		.map((server) => server.name),
});
