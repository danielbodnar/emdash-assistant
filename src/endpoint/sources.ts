/**
 * The extension tool sources the chat endpoint runs, in order. Order sets the
 * order of their prompt lines, and the first source wins a tool name clash
 * (names are namespaced, so a clash means a bug, not a feature).
 */
import { bundleInstructionSource } from "../bundles/source.ts";
import { mcpToolSource } from "../mcp/source.ts";
import { pluginToolSource } from "../plugin-tools/source.ts";
import { skillToolSource } from "../skills/source.ts";
import { webToolSource } from "../web/source.ts";
import type { NamedToolSource } from "./extensions.ts";

export const EXTENSION_SOURCES: readonly NamedToolSource[] = [
	{ id: "bundles", source: bundleInstructionSource },
	{ id: "skills", source: skillToolSource },
	{ id: "web", source: webToolSource },
	{ id: "plugins", source: pluginToolSource },
	{ id: "mcp", source: mcpToolSource },
];
