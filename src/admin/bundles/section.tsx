/**
 * Bundles section of the Assistant settings page.
 *
 * Installing is two steps: preview, which lists what the manifest would add,
 * replace and remove, each MCP server's URL and tools, and the instructions,
 * and writes nothing; then install. Editing the URL or the JSON after a
 * preview drops the preview. The install sends the preview's digest, and the
 * server refuses content that changed since, so what gets installed is what
 * was shown. Each installed bundle can be switched off, which hides all its
 * parts from the chat, or uninstalled after a confirmation.
 */
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { BundleSourceInput } from "../../bundles/routes.ts";
import {
	bundleListSchema,
	planSummarySchema,
	uninstallResultSchema,
	type BundleView,
	type PlanSummary,
} from "../../bundles/view.ts";
import { EXTENSION_ROUTES, bundleRecordSchema } from "../../types.ts";
import { createRouteClient } from "../settings/client.ts";
import {
	SectionHeader,
	StatusLine,
	TextAreaField,
	TextField,
	ToggleField,
} from "../settings/fields.tsx";
import { hashFor, type SettingsSectionProps } from "../settings/sections.ts";
import {
	blockers,
	canInstall,
	componentSummary,
	missingKeyText,
	nameGroups,
	previewHeadline,
	serverLines,
	sourceBody,
	sourceText,
	type InstallMode,
} from "./view.ts";
// oxlint-disable-next-line import/no-unassigned-import -- a stylesheet, bundled by Vite
import "./bundles.css";

const callRoute = createRouteClient();

const loadBundles = async (): Promise<Load> => {
	const result = await callRoute(EXTENSION_ROUTES.bundles, { method: "GET" }, bundleListSchema);
	return result.ok
		? { kind: "ready", bundles: result.value }
		: { kind: "failed", message: result.message };
};

type Status = { message: string | null; tone: "info" | "success" | "error" };
const IDLE: Status = { message: null, tone: "info" };

type Load =
	| { kind: "loading"; bundles: readonly BundleView[] }
	| { kind: "failed"; message: string }
	| { kind: "ready"; bundles: readonly BundleView[] };

const NameList = ({ title, groups }: { title: string; groups: ReturnType<typeof nameGroups> }) =>
	groups.length === 0 ? null : (
		<div className="eda-bundles__names">
			<h4 className="eda-bundles__names-title">{title}</h4>
			<dl className="eda-bundles__groups">
				{groups.map((group) => (
					<div key={group.label} className="eda-bundles__group">
						<dt>{group.label}</dt>
						<dd>
							<ul className="eda-bundles__chips">
								{group.names.map((name) => (
									<li key={name} className="eda-bundles__chip">
										{name}
									</li>
								))}
							</ul>
						</dd>
					</div>
				))}
			</dl>
		</div>
	);

const Preview = ({
	summary,
	busy,
	onInstall,
	onCancel,
}: {
	summary: PlanSummary;
	busy: boolean;
	onInstall(): void;
	onCancel(): void;
}) => {
	const headingId = useId();
	const heading = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		heading.current?.focus();
	}, []);
	const problems = blockers(summary);
	const allowed = canInstall(summary);
	return (
		<section className="eda-bundles__preview" aria-labelledby={headingId}>
			<h3 id={headingId} ref={heading} tabIndex={-1} className="eda-bundles__preview-title">
				{previewHeadline(summary)}
			</h3>
			{summary.description !== "" && <p className="eda-hint">{summary.description}</p>}
			<NameList title="Adds" groups={nameGroups(summary.creates)} />
			<NameList title="Replaces" groups={nameGroups(summary.replaces)} />
			<NameList title="Removes" groups={nameGroups(summary.removes)} />
			{summary.servers.length > 0 && (
				<div className="eda-bundles__names">
					<h4 className="eda-bundles__names-title">MCP servers it connects to</h4>
					<ul className="eda-bundles__servers">
						{summary.servers.map((server) => (
							<li key={server.name} className="eda-bundles__server">
								<p>
									<strong>{server.name}</strong> <code>{server.url}</code>
								</p>
								<ul className="eda-bundles__server-lines">
									{serverLines(server).map((line) => (
										<li key={line}>{line}</li>
									))}
								</ul>
							</li>
						))}
					</ul>
				</div>
			)}
			{summary.hasSystemPrompt && (
				<div className="eda-bundles__names">
					<h4 className="eda-bundles__names-title">Instructions it adds to the system prompt</h4>
					<pre className="eda-bundles__prompt" tabIndex={0} aria-label="Bundle instructions">
						{summary.systemPrompt}
					</pre>
				</div>
			)}
			{summary.keysNeeded.length > 0 && (
				<p className="eda-bundles__note" data-tone="warning">
					{missingKeyText(summary.keysNeeded)} Enter keys in{" "}
					<a href={hashFor("mcp-servers")}>MCP servers</a> after installing.
				</p>
			)}
			{problems.length > 0 && (
				<div className="eda-bundles__note" data-tone="error">
					<p>This bundle can't be installed:</p>
					<ul>
						{problems.map((problem) => (
							<li key={problem}>{problem}</li>
						))}
					</ul>
				</div>
			)}
			<div className="eda-bundles__actions">
				<button
					type="button"
					className="eda-button eda-button--primary"
					disabled={!allowed || busy}
					onClick={onInstall}
				>
					{summary.previousVersion === null ? "Install" : "Update"}
				</button>
				<button type="button" className="eda-button" disabled={busy} onClick={onCancel}>
					Cancel
				</button>
			</div>
		</section>
	);
};

const InstallForm = ({ onInstalled }: { onInstalled(message: string): void }) => {
	const modeName = useId();
	const [mode, setMode] = useState<InstallMode>("url");
	const [url, setUrl] = useState("");
	const [manifest, setManifest] = useState("");
	const [fieldError, setFieldError] = useState<{
		field: "url" | "manifest";
		message: string;
	} | null>(null);
	const [preview, setPreview] = useState<{ body: BundleSourceInput; summary: PlanSummary } | null>(
		null,
	);
	/** Keys the preview, so each new one mounts afresh and takes focus. */
	const [previewCount, setPreviewCount] = useState(0);
	const [busy, setBusy] = useState(false);
	const [status, setStatus] = useState<Status>(IDLE);

	const edited = () => {
		setPreview(null);
		setFieldError(null);
	};

	const onPreview = async (event: FormEvent) => {
		event.preventDefault();
		const body = sourceBody(mode, url, manifest);
		if (!body.ok) {
			setFieldError({ field: body.field, message: body.message });
			return;
		}
		setBusy(true);
		setStatus({ message: "Checking the manifest…", tone: "info" });
		const result = await callRoute(
			EXTENSION_ROUTES.bundlesPreview,
			{ body: body.body },
			planSummarySchema,
		);
		setBusy(false);
		if (!result.ok) {
			setPreview(null);
			setStatus({ message: result.message, tone: "error" });
			return;
		}
		setStatus(IDLE);
		setPreviewCount((count) => count + 1);
		setPreview({ body: body.body, summary: result.value });
	};

	const onInstall = async () => {
		if (preview === null) return;
		setBusy(true);
		setStatus({ message: "Installing…", tone: "info" });
		const result = await callRoute(
			EXTENSION_ROUTES.bundlesInstall,
			{ body: { ...preview.body, digest: preview.summary.digest } },
			bundleRecordSchema,
		);
		setBusy(false);
		if (!result.ok) {
			setStatus({ message: result.message, tone: "error" });
			return;
		}
		setPreview(null);
		setUrl("");
		setManifest("");
		setStatus(IDLE);
		onInstalled(`Installed ${result.value.name} ${result.value.version}.`);
	};

	return (
		<div className="eda-bundles__install">
			<form className="eda-fieldset eda-bundles__form" onSubmit={onPreview} noValidate>
				<fieldset className="eda-bundles__modes">
					<legend className="eda-label">Install from</legend>
					{(
						[
							["url", "A URL"],
							["paste", "Pasted JSON"],
						] as const
					).map(([value, label]) => (
						<label key={value} className="eda-choice">
							<input
								type="radio"
								name={modeName}
								value={value}
								checked={mode === value}
								onChange={() => {
									setMode(value);
									edited();
								}}
							/>
							{label}
						</label>
					))}
				</fieldset>
				{mode === "url" ? (
					<TextField
						label="Manifest URL"
						type="url"
						placeholder="https://example.com/bundles/newsletter.json"
						hint="An https address on a public host. It's fetched on preview and again on install, and the install stops if it changed."
						value={url}
						error={fieldError?.field === "url" ? fieldError.message : null}
						onChange={(value) => {
							setUrl(value);
							edited();
						}}
					/>
				) : (
					<TextAreaField
						label="Manifest JSON"
						code
						rows={10}
						hint="Name, version, and any MCP servers, skills and presets. Manifests can't contain keys or tokens."
						value={manifest}
						error={fieldError?.field === "manifest" ? fieldError.message : null}
						onChange={(value) => {
							setManifest(value);
							edited();
						}}
					/>
				)}
				<div className="eda-bundles__actions">
					<button type="submit" className="eda-button" disabled={busy}>
						Preview
					</button>
				</div>
				<StatusLine message={status.message} tone={status.tone} />
			</form>
			{preview !== null && (
				<Preview
					key={previewCount}
					summary={preview.summary}
					busy={busy}
					onInstall={() => void onInstall()}
					onCancel={() => {
						setPreview(null);
						setStatus(IDLE);
					}}
				/>
			)}
		</div>
	);
};

const BundleCard = ({
	bundle,
	onChanged,
}: {
	bundle: BundleView;
	/** `gone` is true when the card itself goes away, so focus has to move. */
	onChanged(status: Status, gone?: boolean): void;
}) => {
	const headingId = useId();
	const [busy, setBusy] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const confirmButton = useRef<HTMLButtonElement>(null);
	const uninstallButton = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (confirming) confirmButton.current?.focus();
	}, [confirming]);

	const toggle = async (enabled: boolean) => {
		setBusy(true);
		const result = await callRoute(
			EXTENSION_ROUTES.bundlesToggle,
			{ body: { id: bundle.id, enabled } },
			bundleRecordSchema,
		);
		setBusy(false);
		onChanged(
			result.ok
				? { message: `${bundle.name} is ${enabled ? "on" : "off"}.`, tone: "success" }
				: { message: result.message, tone: "error" },
		);
	};

	const uninstall = async () => {
		setBusy(true);
		const result = await callRoute(
			EXTENSION_ROUTES.bundlesUninstall,
			{ body: { id: bundle.id } },
			uninstallResultSchema,
		);
		setBusy(false);
		setConfirming(false);
		onChanged(
			result.ok
				? { message: `Uninstalled ${bundle.name}.`, tone: "success" }
				: { message: result.message, tone: "error" },
			result.ok,
		);
	};

	return (
		<article
			className="eda-bundles__card"
			aria-labelledby={headingId}
			data-off={bundle.enabled ? undefined : ""}
		>
			<header className="eda-bundles__card-head">
				<h3 id={headingId} className="eda-bundles__card-title">
					{bundle.name}
				</h3>
				<span className="eda-badge">{bundle.version}</span>
			</header>
			{bundle.description !== "" && <p className="eda-bundles__text">{bundle.description}</p>}
			<p className="eda-hint">
				{componentSummary(bundle.componentNames)}
				{bundle.systemPrompt.trim() !== "" ? ", plus instructions" : ""}
			</p>
			<NameList title="Contents" groups={nameGroups(bundle.componentNames)} />
			<p className="eda-hint eda-bundles__source">{sourceText(bundle)}</p>
			{bundle.missingKeys.length > 0 && (
				<p className="eda-bundles__note" data-tone="warning">
					{missingKeyText(bundle.missingKeys)}{" "}
					<a href={hashFor("mcp-servers")}>Enter keys in MCP servers</a>
				</p>
			)}
			<ToggleField
				label="Use in the chat"
				hint="Off hides its tools, skills, presets and instructions from the chat. Nothing is deleted."
				checked={bundle.enabled}
				disabled={busy}
				onChange={(enabled) => void toggle(enabled)}
			/>
			{confirming ? (
				<div className="eda-bundles__confirm" role="group" aria-label={`Uninstall ${bundle.name}`}>
					<p>
						Uninstall {bundle.name}? Its MCP servers, skills and presets are deleted, with the keys
						entered for them.
					</p>
					<div className="eda-bundles__actions">
						<button
							ref={confirmButton}
							type="button"
							className="eda-button eda-bundles__danger"
							disabled={busy}
							onClick={() => void uninstall()}
						>
							Uninstall
						</button>
						<button
							type="button"
							className="eda-button"
							disabled={busy}
							onClick={() => {
								setConfirming(false);
								uninstallButton.current?.focus();
							}}
						>
							Keep it
						</button>
					</div>
				</div>
			) : (
				<div className="eda-bundles__actions">
					<button
						ref={uninstallButton}
						type="button"
						className="eda-button"
						disabled={busy}
						onClick={() => setConfirming(true)}
					>
						Uninstall…
					</button>
				</div>
			)}
		</article>
	);
};

const BundlesSection = ({ headingId }: SettingsSectionProps) => {
	const listHeadingId = useId();
	const [load, setLoad] = useState<Load>({ kind: "loading", bundles: [] });
	const [status, setStatus] = useState<Status>(IDLE);

	/** Marks the list as loading, keeping what's shown; the effect below loads it. */
	const refresh = () =>
		setLoad((current) => ({
			kind: "loading",
			bundles: current.kind === "failed" ? [] : current.bundles,
		}));

	const loading = load.kind === "loading";
	useEffect(() => {
		if (!loading) return undefined;
		let live = true;
		void loadBundles().then((next) => {
			if (live) setLoad(next);
		});
		return () => {
			live = false;
		};
	}, [loading]);

	const listHeading = useRef<HTMLHeadingElement>(null);

	/**
	 * Shows the outcome and reloads the list. After an install or an uninstall
	 * the control that had focus is gone, so focus moves to the Installed heading.
	 */
	const changed = (next: Status, moveFocus = false) => {
		setStatus(next);
		refresh();
		if (moveFocus) requestAnimationFrame(() => listHeading.current?.focus());
	};

	const shown = load.kind === "failed" ? [] : load.bundles;

	return (
		<section className="eda-bundles" aria-labelledby={headingId}>
			<SectionHeader
				headingId={headingId}
				title="Bundles"
				description={
					<p className="eda-hint">
						A bundle installs MCP servers, skills, presets and instructions together, from a JSON
						manifest. Keys are never part of a manifest; enter them in MCP servers after installing.
					</p>
				}
			/>
			<InstallForm onInstalled={(message) => changed({ message, tone: "success" }, true)} />
			<StatusLine message={status.message} tone={status.tone} />
			<section className="eda-bundles__installed" aria-labelledby={listHeadingId}>
				<h3 id={listHeadingId} ref={listHeading} tabIndex={-1} className="eda-bundles__list-title">
					Installed
				</h3>
				{loading && shown.length === 0 && (
					<p className="eda-loading" role="status">
						Loading bundles…
					</p>
				)}
				{load.kind === "failed" && (
					<div className="eda-bundles__note" data-tone="error">
						<p>{load.message}</p>
						<button type="button" className="eda-button" onClick={refresh}>
							Try again
						</button>
					</div>
				)}
				{load.kind === "ready" && shown.length === 0 && (
					<p className="eda-hint">No bundles installed.</p>
				)}
				{shown.length > 0 && (
					<div className="eda-bundles__list" aria-busy={loading ? true : undefined}>
						{shown.map((bundle) => (
							<BundleCard key={bundle.id} bundle={bundle} onChanged={changed} />
						))}
					</div>
				)}
			</section>
		</section>
	);
};

export default BundlesSection;
