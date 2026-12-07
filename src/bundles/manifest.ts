/**
 * Pure: turns manifest text into a BundleManifest, or a message that names
 * the problem. Checks run in this order: size, JSON syntax, secrets, schema,
 * duplicate names. The secret check runs before the schema so a manifest
 * carrying a token is refused as such, and no message ever echoes a value.
 */
import type { z } from "zod";
import { EXTENSION_LIMITS, bundleManifestSchema, type BundleManifest } from "../types.ts";
import { describePaths, findSecretKeys } from "./secrets-scan.ts";

export type ParseManifestResult =
	| { ok: true; manifest: BundleManifest }
	| { ok: false; message: string };

/** Most schema problems listed in one message. */
const MAX_ISSUES = 3;
const SAFE_KEY = /^[A-Za-z0-9_-]{1,64}$/;

const encoder = new TextEncoder();

/** Pure: "900 kB" for 900000. */
export const formatLimit = (bytes: number): string =>
	bytes >= 1000 ? `${Math.floor(bytes / 1000)} kB` : `${bytes} bytes`;

export const tooLargeMessage = (): string =>
	`The manifest is too large. Manifests can be at most ${formatLimit(EXTENSION_LIMITS.bundleManifestBytes)}.`;

/** Pure: `presets[0].command` from a zod issue path. */
export const formatPath = (path: readonly PropertyKey[]): string =>
	path.reduce<string>((out, part) => {
		if (typeof part === "number") return `${out}[${part}]`;
		const name = typeof part === "string" && SAFE_KEY.test(part) ? part : "?";
		return out === "" ? name : `${out}.${name}`;
	}, "");

/** Pure: one issue as `<path>: <problem>`, without echoing input values. */
const describeIssue = (issue: z.core.$ZodIssue): string => {
	const where = formatPath(issue.path) || "manifest";
	if (issue.code === "unrecognized_keys") {
		const keys = issue.keys.map((key) => (SAFE_KEY.test(key) ? key : "?")).join(", ");
		return `${where}: unknown key ${keys}`;
	}
	if (issue.code === "invalid_union") return `${where}: doesn't match any allowed shape`;
	return `${where}: ${issue.message.slice(0, 160)}`;
};

/** Pure: names used twice inside one manifest, as `presets[2].command`. */
const duplicates = (manifest: BundleManifest): string[] => {
	const found: string[] = [];
	const scan = <T>(
		items: readonly T[] | undefined,
		key: (item: T) => string,
		label: (index: number) => string,
	) => {
		const seen = new Set<string>();
		(items ?? []).forEach((item, index) => {
			const value = key(item);
			if (seen.has(value)) found.push(label(index));
			seen.add(value);
		});
	};
	scan(
		manifest.mcpServers,
		(server) => server.name,
		(index) => `mcpServers[${index}].name`,
	);
	scan(
		manifest.presets,
		(preset) => preset.command,
		(index) => `presets[${index}].command`,
	);
	return found;
};

export const parseManifest = (text: string): ParseManifestResult => {
	if (encoder.encode(text).byteLength > EXTENSION_LIMITS.bundleManifestBytes) {
		return { ok: false, message: tooLargeMessage() };
	}
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return { ok: false, message: "The manifest isn't valid JSON." };
	}
	const secrets = findSecretKeys(raw);
	if (secrets.length > 0) {
		return {
			ok: false,
			message: `Manifests can't contain secrets: ${describePaths(secrets)}. Name the header in authHeader and enter the key in MCP servers after install.`,
		};
	}
	const parsed = bundleManifestSchema.safeParse(raw);
	if (!parsed.success) {
		const issues = parsed.error.issues.slice(0, MAX_ISSUES).map(describeIssue);
		const more = parsed.error.issues.length - issues.length;
		const suffix = more > 0 ? ` (and ${more} more)` : "";
		return { ok: false, message: `The manifest isn't valid: ${issues.join("; ")}${suffix}.` };
	}
	const repeated = duplicates(parsed.data);
	if (repeated.length > 0) {
		return {
			ok: false,
			message: `The manifest uses a name twice: ${describePaths(repeated)}.`,
		};
	}
	return { ok: true, manifest: parsed.data };
};
