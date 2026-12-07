/**
 * ContentPort over EmDash's MCP tools. Every call goes through EmDash's own
 * tool handlers, so EmDash applies the signed-in user's role, ownership and
 * draft-visibility checks; this module adds none of its own and can't widen
 * them.
 *
 * The transport is injected as an McpToolCaller (mcp-port.ts provides the
 * in-process one), so this module is tested with plain functions.
 */
import {
	isPortError,
	portError,
	type CollectionSchema,
	type ContentPort,
	type DraftInput,
	type EntrySummary,
} from "../../types.ts";
import {
	collectionSupports,
	containsTruncation,
	entryItem,
	entryRev,
	LIMITS,
	toCollectionSchema,
	toCollectionSummaries,
	toEntry,
	toEntrySummaries,
	toEntrySummary,
	toMenuSummaries,
	toSearchSummaries,
	toTermSummaries,
} from "./map.ts";

/** Calls one EmDash MCP tool and returns its JSON data, or throws a PortError. */
export type McpToolCaller = (name: string, args: Record<string, unknown>) => Promise<unknown>;

const clampLimit = (limit: number | undefined): number =>
	Math.max(1, Math.min(Math.trunc(limit ?? 20), LIMITS.listItems));

const withId = (item: Record<string, unknown>, id: string): Record<string, unknown> =>
	typeof item.id === "string" && item.id ? item : { ...item, id };

const matches = (entry: EntrySummary, needle: string): boolean =>
	[entry.title, entry.slug].some((text) => text?.toLowerCase().includes(needle) ?? false);

/** True when an edit to this entry can't reach the live site. */
const editStaysDraft = (status: unknown, supports: readonly string[]): boolean =>
	status === "draft" || supports.includes("revisions");

export const createContentPort = (call: McpToolCaller, adminBase: string): ContentPort => {
	const recent = async (collection: string, limit: number): Promise<readonly EntrySummary[]> =>
		toEntrySummaries(
			await call("content_list", { collection, limit, orderBy: "updatedAt", order: "desc" }),
			collection,
			adminBase,
			limit,
		);

	/** Recent entries filtered by title or slug, for collections search doesn't index. */
	const scan = async (
		query: string,
		collection: string,
		limit: number,
	): Promise<readonly EntrySummary[]> => {
		const needle = query.toLowerCase();
		const rows = await recent(collection, 100);
		return rows.filter((entry) => matches(entry, needle)).slice(0, limit);
	};

	const revFor = async (collection: string, id: string, action: string): Promise<string> => {
		const rev = entryRev(await call("content_get", { collection, id }));
		if (!rev) throw portError("forbidden", `You can't ${action} entries in ${collection}.`);
		return rev;
	};

	const supportsOf = async (collection: string): Promise<readonly string[]> => {
		try {
			return collectionSupports(await call("schema_get_collection", { slug: collection }));
		} catch (error) {
			// Users below editor can't read schemas; treat that as "no revisions".
			if (isPortError(error) && error.code === "forbidden") return [];
			throw error;
		}
	};

	const createDraft = async (input: DraftInput): Promise<EntrySummary> => {
		const args: Record<string, unknown> = { collection: input.collection, data: input.data };
		if (input.slug !== undefined) args.slug = input.slug;
		const created = await call("content_create", args);
		return toEntrySummary(entryItem(created), input.collection, adminBase);
	};

	const updateDraft = async (input: DraftInput & { id: string }): Promise<EntrySummary> => {
		if (!input.rev) {
			throw portError("invalid", "Updating an entry needs its rev: call getEntry first.");
		}
		const current = entryItem(
			await call("content_get", { collection: input.collection, id: input.id }),
		);
		if (current.status !== "draft") {
			const supports = await supportsOf(input.collection);
			if (!editStaysDraft(current.status, supports)) {
				throw portError(
					"conflict",
					`This entry is ${String(current.status)} and ${input.collection} keeps no draft revisions, so an edit would change the live site. Edit it in the admin instead.`,
				);
			}
		}
		const args: Record<string, unknown> = {
			collection: input.collection,
			id: input.id,
			data: input.data,
			_rev: input.rev,
		};
		if (input.slug !== undefined) args.slug = input.slug;
		const updated = await call("content_update", args);
		return toEntrySummary(withId(entryItem(updated), input.id), input.collection, adminBase);
	};

	return {
		listCollections: async () => toCollectionSummaries(await call("schema_list_collections", {})),

		getSchema: async (collection): Promise<CollectionSchema> =>
			toCollectionSchema(await call("schema_get_collection", { slug: collection })),

		search: async (query, options = {}) => {
			const limit = clampLimit(options.limit);
			const { collection } = options;
			const text = query.trim();
			if (!text) {
				if (!collection) throw portError("invalid", "Give a search query or a collection.");
				return recent(collection, limit);
			}
			const args: Record<string, unknown> = { query: text, limit };
			if (collection) args.collections = [collection];
			try {
				const hits = toSearchSummaries(await call("search", args), adminBase, limit);
				if (hits.length > 0 || !collection) return hits;
			} catch (error) {
				if (!collection || (isPortError(error) && error.code === "forbidden")) throw error;
			}
			return scan(text, collection, limit);
		},

		getEntry: async (collection, id) =>
			toEntry(await call("content_get", { collection, id, markdown: true }), collection, adminBase),

		draftEntry: async (input) => {
			if (containsTruncation(input.data)) {
				throw portError(
					"invalid",
					"The data contains text that getEntry shortened. Send only the fields you change, with their full values.",
				);
			}
			return input.id === undefined ? createDraft(input) : updateDraft({ ...input, id: input.id });
		},

		publish: async (collection, id, reviewed) => {
			const current = await call("content_get", { collection, id });
			const rev = entryRev(current);
			if (!rev) throw portError("forbidden", `You can't publish entries in ${collection}.`);
			if (rev !== reviewed.rev) {
				throw portError(
					"conflict",
					"The entry changed after it was shown for approval, so it wasn't published. Read it again with getEntry and ask for approval again.",
				);
			}
			const title = toEntrySummary(entryItem(current), collection, adminBase).title ?? "";
			if (title !== reviewed.title) {
				throw portError(
					"conflict",
					"The title on the approval doesn't match the entry, so it wasn't published. Use the title getEntry returned.",
				);
			}
			// EmDash also refuses a stale _rev, so a change between the read and this call fails.
			const published = await call("content_publish", { collection, id, _rev: reviewed.rev });
			return toEntrySummary(withId(entryItem(published), id), collection, adminBase);
		},

		unpublish: async (collection, id) => {
			const rev = await revFor(collection, id, "unpublish");
			const unpublished = await call("content_unpublish", { collection, id, _rev: rev });
			return toEntrySummary(withId(entryItem(unpublished), id), collection, adminBase);
		},

		listMenus: async () => toMenuSummaries(await call("menu_list", {})),

		listTerms: async (taxonomy) =>
			toTermSummaries(await call("taxonomy_list_terms", { taxonomy, limit: 100 })),
	};
};
