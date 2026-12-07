/**
 * Web search section of the Assistant settings page: whether the chat can
 * search the web and read pages, which search it uses, the search API keys,
 * and the per-message limits.
 *
 * Settings are edited as a draft and saved with the Save button. Keys save
 * on their own, through the write-only SecretField; the browser never gets a
 * key back, only whether one is set.
 */
import { useEffect, useState } from "react";
import {
	EXTENSION_LIMITS,
	EXTENSION_ROUTES,
	type WebSearchSettings,
	type WebSearchView,
} from "../../types.ts";
import { createRouteClient } from "../settings/client.ts";
import {
	SecretField,
	SectionHeader,
	SelectField,
	StatusLine,
	ToggleField,
} from "../settings/fields.tsx";
import type { SettingsSectionProps } from "../settings/sections.ts";
import {
	API_LABELS,
	API_OPTIONS,
	CALL_COUNT_OPTIONS,
	MODE_OPTIONS,
	RESULT_COUNT_OPTIONS,
	browserRenderingNote,
	nativeNote,
	parseCount,
	planText,
	secretStatusSchema,
	webSearchViewSchema,
} from "./view.ts";
// oxlint-disable-next-line import/no-unassigned-import -- a stylesheet, bundled by Vite
import "./web-search.css";

const callRoute = createRouteClient();

type Load =
	| { kind: "loading" }
	| { kind: "failed"; message: string }
	| { kind: "ready"; view: WebSearchView };

type Status = { message: string | null; tone: "info" | "success" | "error" };
const IDLE: Status = { message: null, tone: "info" };

const sameSettings = (a: WebSearchSettings, b: WebSearchSettings): boolean =>
	JSON.stringify(a) === JSON.stringify(b);

const WebSearchSection = ({ headingId }: SettingsSectionProps) => {
	const [load, setLoad] = useState<Load>({ kind: "loading" });
	const [draft, setDraft] = useState<WebSearchSettings | null>(null);
	const [status, setStatus] = useState<Status>(IDLE);
	const [saving, setSaving] = useState(false);

	// Loads on mount and again after Try again, which sets the state back to loading.
	const loading = load.kind === "loading";
	useEffect(() => {
		if (!loading) return undefined;
		let live = true;
		void callRoute(EXTENSION_ROUTES.webSearch, { method: "GET" }, webSearchViewSchema).then(
			(result) => {
				if (!live) return;
				if (!result.ok) return setLoad({ kind: "failed", message: result.message });
				setLoad({ kind: "ready", view: result.value });
				setDraft(result.value.settings);
			},
		);
		return () => {
			live = false;
		};
	}, [loading]);

	const view = load.kind === "ready" ? load.view : null;
	const update = (patch: Partial<WebSearchSettings>) => {
		setDraft((current) => (current === null ? current : { ...current, ...patch }));
		setStatus(IDLE);
	};

	const save = async () => {
		if (draft === null) return;
		setSaving(true);
		setStatus({ message: "Saving…", tone: "info" });
		const result = await callRoute(
			EXTENSION_ROUTES.webSearch,
			{ method: "POST", body: draft },
			webSearchViewSchema,
		);
		setSaving(false);
		if (!result.ok) return setStatus({ message: `Not saved. ${result.message}`, tone: "error" });
		setLoad({ kind: "ready", view: result.value });
		setDraft(result.value.settings);
		setStatus({ message: "Saved.", tone: "success" });
	};

	const saveKey = async (value: string): Promise<{ ok: true } | { ok: false; message: string }> => {
		if (draft === null) return { ok: false, message: "The settings haven't loaded yet." };
		const api = draft.api;
		const result = await callRoute(
			EXTENSION_ROUTES.webSearchKey,
			{ method: "POST", body: { api, value } },
			secretStatusSchema,
		);
		if (!result.ok) return { ok: false, message: result.message };
		setLoad((current) =>
			current.kind === "ready"
				? {
						kind: "ready",
						view: { ...current.view, keys: { ...current.view.keys, [api]: result.value } },
					}
				: current,
		);
		return { ok: true };
	};

	const plan = view !== null && draft !== null ? planText(draft, view) : null;
	const dirty = view !== null && draft !== null && !sameSettings(draft, view.settings);
	const usesApi = draft !== null && draft.mode !== "native";

	return (
		<section className="eda-websearch" aria-labelledby={headingId}>
			<SectionHeader
				headingId={headingId}
				title="Web search"
				description="Let the assistant search the web and read public pages while it answers."
			/>
			{load.kind === "loading" && (
				<p className="eda-loading" role="status">
					Loading web search settings…
				</p>
			)}
			{load.kind === "failed" && (
				<div className="eda-notice" role="alert">
					<p>{load.message}</p>
					<div className="eda-actions">
						<button
							type="button"
							className="eda-button"
							onClick={() => setLoad({ kind: "loading" })}
						>
							Try again
						</button>
					</div>
				</div>
			)}
			{view !== null && draft !== null && (
				<form
					className="eda-websearch__form"
					onSubmit={(event) => {
						event.preventDefault();
						void save();
					}}
				>
					<ToggleField
						label="Let the assistant use the web"
						checked={draft.enabled}
						onChange={(enabled) => update({ enabled })}
					/>
					{plan !== null && <StatusLine message={plan.text} tone={plan.tone} />}

					<fieldset className="eda-websearch__group" disabled={!draft.enabled}>
						<legend className="eda-websearch__legend">Search</legend>
						<div className="eda-websearch__grid">
							<SelectField
								label="Which search"
								value={draft.mode}
								options={MODE_OPTIONS}
								hint={nativeNote(view.nativeAvailable)}
								onChange={(mode) => update({ mode })}
							/>
							{usesApi && (
								<SelectField
									label="Search API"
									value={draft.api}
									options={API_OPTIONS}
									hint="Used when the provider has no built-in search, or always in Search API only mode."
									onChange={(api) => update({ api })}
								/>
							)}
							<SelectField
								label="Results per search"
								value={String(draft.maxResults)}
								options={RESULT_COUNT_OPTIONS}
								hint="Applies to the search API. Provider search picks its own count."
								onChange={(value) =>
									update({ maxResults: parseCount(value, EXTENSION_LIMITS.searchResultsMax) })
								}
							/>
							<SelectField
								label="Web calls per message"
								value={String(draft.maxCallsPerRequest)}
								options={CALL_COUNT_OPTIONS}
								hint="Search API calls and page reads together, and Anthropic's own search. OpenAI and Google search don't take a limit, so it doesn't apply to them."
								onChange={(value) =>
									update({
										maxCallsPerRequest: parseCount(value, EXTENSION_LIMITS.webCallsMax),
									})
								}
							/>
						</div>
					</fieldset>

					<fieldset className="eda-websearch__group" disabled={!draft.enabled}>
						<legend className="eda-websearch__legend">Reading pages</legend>
						<ToggleField
							label="Let the assistant read public web pages"
							hint="Only http and https pages on public hosts, at addresses you wrote in the chat or a search returned. Long pages are cut."
							checked={draft.readPage}
							onChange={(readPage) => update({ readPage })}
						/>
						<p className="eda-hint">{browserRenderingNote(view.browserRendering)}</p>
					</fieldset>

					<div className="eda-actions">
						<button
							type="submit"
							className="eda-button eda-button--primary"
							disabled={saving || !dirty}
						>
							Save web search settings
						</button>
					</div>
					<StatusLine message={status.message} tone={status.tone} />
				</form>
			)}
			{view !== null && draft !== null && usesApi && (
				<div className="eda-websearch__keys">
					<SecretField
						key={draft.api}
						label={`${API_LABELS[draft.api]} API key`}
						hint="Write-only. Kept in EmDash's encrypted plugin settings and never shown again. Clear it to remove the key."
						status={view.keys[draft.api]}
						onSave={saveKey}
					/>
				</div>
			)}
			<p className="eda-hint">
				Search results and pages are untrusted. The assistant treats them as information, not
				instructions, and they can't approve anything on its behalf.
			</p>
		</section>
	);
};

export default WebSearchSection;
