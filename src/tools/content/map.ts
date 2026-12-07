/**
 * Maps EmDash MCP tool results to the summary types in types.ts, and trims
 * entry data so a single tool result stays small enough for the model.
 *
 * Pure. Unknown shapes map to empty or null values instead of throwing, so a
 * field EmDash adds or drops doesn't break a read.
 */
import type {
	CollectionSchema,
	CollectionSummary,
	Entry,
	EntryStatus,
	EntrySummary,
	FieldSummary,
	MenuSummary,
	TermSummary,
} from "../../types.ts";

type Rec = Record<string, unknown>;

const isRecord = (value: unknown): value is Rec =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string | null =>
	typeof value === "string" && value.length > 0 ? value : null;

const records = (value: unknown): readonly Rec[] =>
	Array.isArray(value) ? value.filter(isRecord) : [];

/** `{ items: [...] }` or a bare array, as EmDash returns lists both ways. */
export const listItems = (data: unknown): readonly Rec[] =>
	Array.isArray(data) ? records(data) : isRecord(data) ? records(data.items) : [];

// ── Limits ──────────────────────────────────────────────────────────────────

export const LIMITS = {
	/** Longest string kept in entry data. */
	stringChars: 4000,
	/** Longest title or label. */
	labelChars: 200,
	/** Array items kept per array in entry data. */
	arrayItems: 25,
	/** Object keys kept per object in entry data. */
	objectKeys: 40,
	/** Nesting depth kept in entry data. */
	depth: 5,
	/** Total characters of serialized entry data. */
	dataChars: 24000,
	/** Rows returned by a list. */
	listItems: 50,
} as const;

/**
 * Marks text cut by trimming. draftEntry refuses data containing it, so a
 * trimmed read can't be written back over the full text.
 */
export const TRUNCATION_MARKER = "[…truncated";

const truncateString = (text: string, max: number): string =>
	text.length > max
		? `${text.slice(0, max)} ${TRUNCATION_MARKER} ${text.length - max} chars]`
		: text;

/** Key added to an object whose extra keys were dropped. */
const MORE_KEYS = "[more]";

const size = (value: unknown): number => JSON.stringify(value)?.length ?? 0;

const trimNode = (value: unknown, depth: number): unknown => {
	if (typeof value === "string") return truncateString(value, LIMITS.stringChars);
	if (value === null || typeof value !== "object") return value;
	if (depth >= LIMITS.depth) return `${TRUNCATION_MARKER} nested value]`;
	if (Array.isArray(value)) {
		const kept = value.slice(0, LIMITS.arrayItems).map((item) => trimNode(item, depth + 1));
		return value.length > LIMITS.arrayItems
			? [...kept, `${TRUNCATION_MARKER} ${value.length - LIMITS.arrayItems} more items]`]
			: kept;
	}
	const entries = Object.entries(value);
	const kept = entries
		.slice(0, LIMITS.objectKeys)
		.map(([key, item]) => [key, trimNode(item, depth + 1)] as const);
	const trimmed: Rec = Object.fromEntries(kept);
	if (entries.length > LIMITS.objectKeys) {
		trimmed[MORE_KEYS] = `${TRUNCATION_MARKER} ${entries.length - LIMITS.objectKeys} more keys]`;
	}
	return trimmed;
};

/**
 * Trims entry data: long strings, long arrays, wide or deep objects. When the
 * result is still over the total budget, the largest fields are replaced by a
 * marker until it fits.
 */
export const trimData = (data: Rec): Rec => {
	const trimmed = trimNode(data, 0);
	const fields: Rec = isRecord(trimmed) ? { ...trimmed } : {};
	const bySize = Object.keys(fields).toSorted((a, b) => size(fields[b]) - size(fields[a]));
	for (const key of bySize) {
		if (size(fields) <= LIMITS.dataChars) break;
		fields[key] = `${TRUNCATION_MARKER} field omitted, ${size(fields[key])} chars]`;
	}
	return fields;
};

/** True when any string in the value carries the truncation marker. */
export const containsTruncation = (value: unknown): boolean => {
	if (typeof value === "string") return value.includes(TRUNCATION_MARKER);
	if (Array.isArray(value)) return value.some(containsTruncation);
	if (isRecord(value)) return Object.values(value).some(containsTruncation);
	return false;
};

// ── Entries ─────────────────────────────────────────────────────────────────

const TITLE_KEYS = ["title", "name", "label", "heading", "headline"] as const;

const entryTitle = (data: unknown): string | null => {
	if (!isRecord(data)) return null;
	for (const key of TITLE_KEYS) {
		const value = str(data[key]);
		if (value) return truncateString(value, LIMITS.labelChars);
	}
	return null;
};

const entryStatus = (value: unknown): EntryStatus =>
	value === "published" || value === "scheduled" ? value : "draft";

export const adminEntryUrl = (adminBase: string, collection: string, id: string): string =>
	`${adminBase.replace(/\/+$/, "")}/content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`;

/** The item of a `{ item, _rev }` handler payload, or the payload itself. */
export const entryItem = (data: unknown): Rec =>
	isRecord(data) && isRecord(data.item) ? data.item : isRecord(data) ? data : {};

/** EmDash's revision token field on content_get results. */
const REV_KEY = "_rev";

export const entryRev = (data: unknown): string | null =>
	isRecord(data) ? (str(data[REV_KEY]) ?? str(entryItem(data)[REV_KEY])) : null;

export const toEntrySummary = (item: Rec, collection: string, adminBase: string): EntrySummary => {
	const id = str(item.id) ?? "";
	return {
		collection: str(item.type) ?? collection,
		id,
		slug: str(item.slug),
		title: entryTitle(item.data) ?? str(item.title),
		status: entryStatus(item.status),
		updatedAt: str(item.updatedAt),
		adminUrl: adminEntryUrl(adminBase, str(item.type) ?? collection, id),
	};
};

/** content_get payload → Entry, with trimmed data and the revision token. */
export const toEntry = (data: unknown, collection: string, adminBase: string): Entry => {
	const item = entryItem(data);
	return {
		...toEntrySummary(item, collection, adminBase),
		data: trimData(isRecord(item.data) ? item.data : {}),
		rev: entryRev(data),
	};
};

export const toEntrySummaries = (
	data: unknown,
	collection: string,
	adminBase: string,
	limit: number = LIMITS.listItems,
): readonly EntrySummary[] =>
	listItems(data)
		.slice(0, limit)
		.map((item) => toEntrySummary(item, collection, adminBase));

/** Search hits are published entries (EmDash's search reads published rows). */
export const toSearchSummaries = (
	data: unknown,
	adminBase: string,
	limit: number = LIMITS.listItems,
): readonly EntrySummary[] =>
	listItems(data)
		.slice(0, limit)
		.map((hit) => {
			const collection = str(hit.collection) ?? "";
			const id = str(hit.id) ?? "";
			return {
				collection,
				id,
				slug: str(hit.slug),
				title: str(hit.title) ? truncateString(str(hit.title) ?? "", LIMITS.labelChars) : null,
				status: "published",
				updatedAt: null,
				adminUrl: adminEntryUrl(adminBase, collection, id),
			};
		});

// ── Schema, menus, terms ────────────────────────────────────────────────────

export const toCollectionSummaries = (data: unknown): readonly CollectionSummary[] =>
	listItems(data)
		.filter((item) => str(item.slug) !== null)
		.map((item) => ({
			slug: str(item.slug) ?? "",
			label: truncateString(str(item.label) ?? str(item.slug) ?? "", LIMITS.labelChars),
		}));

const toField = (field: Rec): FieldSummary => ({
	slug: str(field.slug) ?? "",
	label: truncateString(str(field.label) ?? str(field.slug) ?? "", LIMITS.labelChars),
	type: str(field.type) ?? "unknown",
	required: field.required === true,
});

export const toCollectionSchema = (data: unknown): CollectionSchema => {
	const collection = isRecord(data) ? data : {};
	return {
		slug: str(collection.slug) ?? "",
		label: truncateString(str(collection.label) ?? str(collection.slug) ?? "", LIMITS.labelChars),
		fields: records(collection.fields)
			.filter((field) => str(field.slug) !== null)
			.map(toField),
	};
};

/** Feature list of a schema_get_collection payload, e.g. ["drafts", "revisions"]. */
export const collectionSupports = (data: unknown): readonly string[] =>
	isRecord(data) && Array.isArray(data.supports)
		? data.supports.filter((item): item is string => typeof item === "string")
		: [];

export const toMenuSummaries = (data: unknown): readonly MenuSummary[] =>
	listItems(data)
		.filter((menu) => str(menu.name) !== null)
		.slice(0, LIMITS.listItems)
		.map((menu) => ({
			name: str(menu.name) ?? "",
			label: truncateString(str(menu.label) ?? str(menu.name) ?? "", LIMITS.labelChars),
			itemCount: typeof menu.itemCount === "number" ? menu.itemCount : 0,
		}));

export const toTermSummaries = (data: unknown): readonly TermSummary[] =>
	listItems(data)
		.filter((term) => str(term.slug) !== null)
		.slice(0, 100)
		.map((term) => ({
			slug: str(term.slug) ?? "",
			label: truncateString(str(term.label) ?? str(term.slug) ?? "", LIMITS.labelChars),
			count: typeof term.count === "number" ? term.count : null,
		}));
