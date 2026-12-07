/**
 * Manifests and skill resolvers shared by the bundles tests.
 */
import { portError } from "../types.ts";
import type { SkillResolvers } from "./apply.ts";

export const skillMd = (name: string, description = `About ${name}.`, body = "Body.") =>
	`---\nname: ${name}\ndescription: ${description}\n---\n${body}`;

export const manifestFixture = (over: Record<string, unknown> = {}) => ({
	name: "newsletter-kit",
	version: "1.0.0",
	description: "Tools for the newsletter.",
	systemPrompt: "Keep newsletters short.",
	mcpServers: [
		{
			name: "mailer",
			url: "https://mcp.mailer.example.com/mcp",
			transport: "http",
			authHeader: "Authorization",
			tools: { send: { allowed: true }, list: { allowed: true, readOnly: true } },
		},
	],
	skills: [
		{ skillMd: skillMd("newsletter-voice"), files: [{ path: "ref/tone.md", content: "Warm." }] },
		{ github: "https://github.com/example/skills/tree/main/layout" },
	],
	presets: [
		{ command: "draft-newsletter", label: "Draft newsletter", prompt: "Draft the newsletter." },
	],
	...over,
});

export const manifestText = (over: Record<string, unknown> = {}) =>
	JSON.stringify(manifestFixture(over));

/** Front matter with `name:` and `description:` lines; enough for these tests. */
const fakeParse: SkillResolvers["parse"] = (text) => {
	const match = /^---\nname: (.+)\ndescription: (.+)\n---\n?([\s\S]*)$/.exec(text);
	if (match === null) return { ok: false, message: "SKILL.md needs front matter." };
	return {
		ok: true,
		skill: {
			name: match[1] ?? "",
			description: match[2] ?? "",
			allowedTools: [],
			body: match[3] ?? "",
		},
	};
};

/** Imports every GitHub URL as a skill named after the URL's last segment. */
export const fakeResolvers = (
	options: { failGitHub?: boolean; githubName?: string } = {},
): SkillResolvers & { imported: string[] } => {
	const imported: string[] = [];
	return {
		imported,
		parse: fakeParse,
		importGitHub: async (url) => {
			imported.push(url);
			if (options.failGitHub) throw portError("not-found", "No SKILL.md at that URL.");
			const name = options.githubName ?? url.split("/").at(-1) ?? "skill";
			return {
				name,
				description: `Imported ${name}.`,
				allowedTools: ["Read"],
				body: "Imported body.",
				files: [],
				sourceUrl: url,
				skipped: [],
			};
		},
	};
};
