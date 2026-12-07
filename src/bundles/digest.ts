/**
 * A digest of exactly what an install would write: the parsed manifest and
 * every resolved skill, GitHub imports included.
 *
 * The preview returns it and the install must send it back. A URL install
 * fetches the manifest and its GitHub skills again, so this is how the
 * install proves it's writing what the admin saw, not whatever the server
 * answered the second time.
 */
import type { BundleManifest } from "../types.ts";
import type { ResolvedSkill } from "./plan.ts";

export const DIGEST_PATTERN = /^[0-9a-f]{64}$/;

const hex = (bytes: ArrayBuffer): string =>
	[...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Pure: the text that's hashed. Key order follows the schemas, so it's stable. */
export const digestInput = (manifest: BundleManifest, skills: readonly ResolvedSkill[]): string =>
	JSON.stringify({ manifest, skills });

/** SHA-256 of `digestInput`, as lower-case hex. */
export const contentDigest = async (
	manifest: BundleManifest,
	skills: readonly ResolvedSkill[],
): Promise<string> =>
	hex(
		await crypto.subtle.digest("SHA-256", new TextEncoder().encode(digestInput(manifest, skills))),
	);
