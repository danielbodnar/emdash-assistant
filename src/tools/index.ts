/**
 * All tools for one request, filtered by what the user may do.
 *
 * contentTools decides which content tools the user's permissions allow.
 * githubTools is added only when ctx.github is set, which the endpoint does
 * only for a configured repo, a token, and a user with plugins:manage.
 */
import type { ToolSet } from "ai";
import type { ToolContext } from "../types.ts";
import { contentTools } from "./content/index.ts";
import { githubTools } from "./github/index.ts";

export interface ToolFactories {
	content: (ctx: ToolContext) => ToolSet;
	github: (ctx: ToolContext) => ToolSet;
}

export const buildToolsWith =
	(factories: ToolFactories) =>
	(ctx: ToolContext): ToolSet => {
		const content = factories.content(ctx);
		const github = ctx.github ? factories.github(ctx) : {};
		const clash = Object.keys(github).find((name) => name in content);
		if (clash !== undefined) throw new Error(`emdash-assistant: tool "${clash}" is defined twice`);
		return { ...content, ...github };
	};

export const buildTools: (ctx: ToolContext) => ToolSet = buildToolsWith({
	content: contentTools,
	github: githubTools,
});
