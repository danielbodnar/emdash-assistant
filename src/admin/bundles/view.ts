/**
 * Pure helpers for the bundles section: the install request body, and the
 * words the preview and the bundle list show.
 */
import { checkPublicUrl } from "../../net/url-policy.ts";
import type { BundleSourceInput } from "../../bundles/routes.ts";
import type { BundleView, NameSet, PlanSummary, ServerPreview } from "../../bundles/view.ts";

export type InstallMode = "url" | "paste";

export type SourceBody =
	| { ok: true; body: BundleSourceInput }
	| { ok: false; field: "url" | "manifest"; message: string };

/** Pure: the preview and install body, or the field to fix. */
export const sourceBody = (mode: InstallMode, url: string, manifest: string): SourceBody => {
	if (mode === "url") {
		const trimmed = url.trim();
		if (trimmed === "") return { ok: false, field: "url", message: "Enter the manifest URL." };
		const checked = checkPublicUrl(trimmed);
		if (!checked.ok) return { ok: false, field: "url", message: checked.message };
		return { ok: true, body: { url: trimmed } };
	}
	if (manifest.trim() === "") {
		return { ok: false, field: "manifest", message: "Paste the manifest JSON." };
	}
	return { ok: true, body: { manifest } };
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export interface NameGroup {
	label: string;
	names: readonly string[];
}

/** Pure: the non-empty kinds of a name set, presets shown as slash commands. */
export const nameGroups = (set: NameSet): NameGroup[] =>
	[
		{ label: "MCP servers", names: set.mcpServers },
		{ label: "Skills", names: set.skills },
		{ label: "Presets", names: set.presets.map((command) => `/${command}`) },
	].filter((group) => group.names.length > 0);

/** Pure: "1 MCP server, 2 skills, 1 preset", or "No components". */
export const componentSummary = (set: NameSet): string => {
	const parts = [
		set.mcpServers.length > 0 ? plural(set.mcpServers.length, "MCP server", "MCP servers") : null,
		set.skills.length > 0 ? plural(set.skills.length, "skill", "skills") : null,
		set.presets.length > 0 ? plural(set.presets.length, "preset", "presets") : null,
	].filter((part): part is string => part !== null);
	return parts.length === 0 ? "No components" : parts.join(", ");
};

/** Pure: the preview's heading. */
export const previewHeadline = (summary: PlanSummary): string => {
	const { name, version, previousVersion } = summary;
	if (previousVersion === null) return `Install ${name} ${version}`;
	if (previousVersion === version) return `Reinstall ${name} ${version}`;
	return `Update ${name} from ${previousVersion} to ${version}`;
};

export const canInstall = (summary: PlanSummary): boolean =>
	summary.clashes.length === 0 && summary.problems.length === 0;

const KIND = { mcpServers: "MCP server", skills: "Skill", presets: "Preset" } as const;

/** Pure: why the install can't go ahead, one line per reason. */
export const blockers = (summary: PlanSummary): string[] => [
	...summary.clashes.map((clash) =>
		clash.reason === "taken"
			? `${KIND[clash.kind]} ${clash.name} already exists outside this bundle. Rename or delete it first.`
			: `${KIND[clash.kind]} ${clash.name} appears twice in the manifest.`,
	),
	...summary.problems,
];

const joinNames = (names: readonly string[]): string =>
	names.length <= 1
		? (names[0] ?? "")
		: `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""}`;

/** Pure: "mailer needs a key." / "mailer and docs need a key." */
export const missingKeyText = (names: readonly string[]): string =>
	`${joinNames(names)} ${names.length === 1 ? "needs" : "need"} a key. ${
		names.length === 1 ? "It stays" : "They stay"
	} off until the key is entered.`;

/** Pure: where a bundle came from. */
export const sourceText = (bundle: BundleView): string =>
	bundle.source.kind === "url" && bundle.source.url !== undefined
		? bundle.source.url
		: "Pasted manifest";

/** Pure: what the preview says about one MCP server, one line each. */
export const serverLines = (server: ServerPreview): string[] => {
	const needApproval = server.allowedTools.filter((tool) => !server.readOnlyTools.includes(tool));
	return [
		server.previousUrl === null ? null : `Moves from ${server.previousUrl}.`,
		server.keyDropped ? "The key entered for it before is deleted. Enter it again." : null,
		server.authHeader === null ? "No key." : `Its key is sent in the ${server.authHeader} header.`,
		server.allowedTools.length === 0
			? "No tools allowed yet."
			: needApproval.length > 0
				? `Allows ${joinNames(needApproval)}. Each call needs your approval.`
				: null,
		server.readOnlyTools.length > 0
			? `Runs ${joinNames(server.readOnlyTools)} without approval, as you marked before.`
			: null,
		server.enabled ? null : "Installed off.",
	].filter((line): line is string => line !== null);
};
