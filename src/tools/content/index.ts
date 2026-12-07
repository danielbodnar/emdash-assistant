/**
 * Content tools: listCollections, getSchema, searchContent, getEntry,
 * listMenus, listTerms, draftEntry, publishEntry, unpublishEntry.
 *
 * A pure factory: ToolContext in, AI SDK tools out. Every tool calls the
 * ContentPort, which is bound to the signed-in user, so EmDash's permission
 * checks apply to each call. Tools the user's role can't use are left out,
 * so the model doesn't plan around them. Approval for publishEntry and
 * unpublishEntry is the endpoint's toolApproval (APPROVAL_REQUIRED).
 */
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { isPortError, type PortErrorCode, type ToolContext } from "../../types.ts";

const ERROR_LABEL: Record<PortErrorCode, string> = {
	forbidden: "Permission denied",
	"not-found": "Not found",
	conflict: "Conflict",
	invalid: "Invalid request",
	unavailable: "Unavailable",
};

/**
 * Rethrows a failure as a short error the model can read. Port errors keep
 * their safe message; anything else gets a fixed one, so stack traces and
 * storage details never reach the model.
 */
export const toToolError = (error: unknown, toolName: string): Error =>
	isPortError(error)
		? new Error(`${ERROR_LABEL[error.code]}: ${error.message}`)
		: new Error(`Unavailable: ${toolName} failed. Try again later.`);

const guarded =
	<I, O>(toolName: string, run: (input: I) => Promise<O>) =>
	async (input: I): Promise<O> => {
		try {
			return await run(input);
		} catch (error) {
			throw toToolError(error, toolName);
		}
	};

// ── Input schemas ───────────────────────────────────────────────────────────

const collection = z
	.string()
	.trim()
	.regex(/^[a-z][a-z0-9_]{0,63}$/, "a collection slug, e.g. posts")
	.describe("Collection slug, e.g. 'posts'. Use listCollections to see them.");

const entryId = z.string().trim().min(1).max(200).describe("Entry id (ULID) or slug.");

export const inputSchemas = {
	listCollections: z.object({}),
	getSchema: z.object({ collection }),
	searchContent: z.object({
		query: z
			.string()
			.trim()
			.max(200)
			.default("")
			.describe("Words to search for. Leave empty to list the newest entries of a collection."),
		collection: collection.optional(),
		limit: z
			.number()
			.int()
			.min(1)
			.max(50)
			.optional()
			.describe("Most results to return (default 20)."),
	}),
	getEntry: z.object({ collection, id: entryId }),
	listMenus: z.object({}),
	listTerms: z.object({
		taxonomy: z
			.string()
			.trim()
			.regex(/^[a-z][a-z0-9_-]{0,63}$/, "a taxonomy name, e.g. category")
			.describe("Taxonomy name, e.g. 'category' or 'tag'."),
	}),
	draftEntry: z
		.object({
			collection,
			id: entryId.optional().describe("Omit to create a new entry. Set to update an existing one."),
			rev: z
				.string()
				.min(1)
				.max(500)
				.optional()
				.describe("Required with id: the rev getEntry returned for this entry."),
			slug: z
				.string()
				.trim()
				.regex(/^[a-z0-9][a-z0-9-]{0,199}$/, "lowercase letters, digits and dashes")
				.optional(),
			data: z
				.record(z.string(), z.unknown())
				.describe(
					"Field values keyed by field slug (see getSchema). Rich text fields take Markdown. On update, send only the fields you change.",
				),
		})
		.refine((input) => input.id === undefined || input.rev !== undefined, {
			message: "rev is required when id is set: call getEntry first",
			path: ["rev"],
		}),
	publishEntry: z.object({
		collection,
		id: entryId,
		rev: z
			.string()
			.min(1)
			.max(500)
			.describe("The rev getEntry returned. Publishing refuses if the entry changed since."),
		title: z
			.string()
			.max(500)
			.describe("The title getEntry returned, or an empty string if it had none."),
	}),
	unpublishEntry: z.object({ collection, id: entryId }),
} as const;

// ── Tools ───────────────────────────────────────────────────────────────────

export const contentTools = (ctx: ToolContext): ToolSet => {
	const port = ctx.content;

	const read: ToolSet = {
		searchContent: tool({
			description:
				"Find entries by words in their text, optionally in one collection. With an empty query and a collection, lists that collection's newest entries, drafts included. Returns id, title, status and an admin link for each.",
			inputSchema: inputSchemas.searchContent,
			execute: guarded("searchContent", (input) => {
				const options: { collection?: string; limit?: number } = {};
				if (input.collection !== undefined) options.collection = input.collection;
				if (input.limit !== undefined) options.limit = input.limit;
				return port.search(input.query, options);
			}),
		}),
		getEntry: tool({
			description:
				"Read one entry: its fields (rich text as Markdown, long values shortened), status, admin link and the rev needed to update it.",
			inputSchema: inputSchemas.getEntry,
			execute: guarded("getEntry", (input) => port.getEntry(input.collection, input.id)),
		}),
		listMenus: tool({
			description: "List the site's navigation menus with their item counts.",
			inputSchema: inputSchemas.listMenus,
			execute: guarded("listMenus", () => port.listMenus()),
		}),
		listTerms: tool({
			description: "List the terms of a taxonomy, such as categories or tags.",
			inputSchema: inputSchemas.listTerms,
			execute: guarded("listTerms", (input) => port.listTerms(input.taxonomy)),
		}),
	};

	const schema: ToolSet = ctx.can("schema:read")
		? {
				listCollections: tool({
					description: "List the site's content collections (content types).",
					inputSchema: inputSchemas.listCollections,
					execute: guarded("listCollections", () => port.listCollections()),
				}),
				getSchema: tool({
					description:
						"Show a collection's fields: slug, label, type and whether each is required. Check this before drafting an entry.",
					inputSchema: inputSchemas.getSchema,
					execute: guarded("getSchema", (input) => port.getSchema(input.collection)),
				}),
			}
		: {};

	const draft: ToolSet = ctx.can("content:create")
		? {
				draftEntry: tool({
					description:
						"Create a new entry as a draft, or save changes to an existing entry as a draft. Never publishes: the live site doesn't change. Returns the draft's admin link; give it to the user.",
					inputSchema: inputSchemas.draftEntry,
					execute: guarded("draftEntry", (input) =>
						port.draftEntry({
							collection: input.collection,
							data: input.data,
							...(input.id !== undefined ? { id: input.id } : {}),
							...(input.rev !== undefined ? { rev: input.rev } : {}),
							...(input.slug !== undefined ? { slug: input.slug } : {}),
						}),
					),
				}),
			}
		: {};

	const publish: ToolSet = ctx.can("content:publish_own")
		? {
				publishEntry: tool({
					description:
						"Publish one revision of an entry, making it live on the site. Call getEntry first and pass its rev and title: the user approves that revision, and publishing refuses if the entry changed since. The user must approve each call.",
					inputSchema: inputSchemas.publishEntry,
					execute: guarded("publishEntry", (input) =>
						port.publish(input.collection, input.id, { rev: input.rev, title: input.title }),
					),
				}),
				unpublishEntry: tool({
					description:
						"Take an entry off the live site, back to draft. The user must approve each call.",
					inputSchema: inputSchemas.unpublishEntry,
					execute: guarded("unpublishEntry", (input) => port.unpublish(input.collection, input.id)),
				}),
			}
		: {};

	return { ...schema, ...read, ...draft, ...publish };
};
