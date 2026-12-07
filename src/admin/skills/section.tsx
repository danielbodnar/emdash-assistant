/**
 * Skills section of the Assistant settings page: paste or edit a SKILL.md,
 * import one from GitHub, and enable, inspect or delete the stored skills.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { EXTENSION_LIMITS, EXTENSION_ROUTES, type SkillSummary } from "../../types.ts";
import { createRouteClient } from "../settings/client.ts";
import {
	SectionHeader,
	StatusLine,
	TextAreaField,
	TextField,
	ToggleField,
} from "../settings/fields.tsx";
import type { SettingsSectionProps } from "../settings/sections.ts";
import {
	SKILL_TEMPLATE,
	deletedSchema,
	editorText,
	formatBytes,
	importMessage,
	importResultSchema,
	skillRecordSchema,
	skillSummarySchema,
	skillsSchema,
	sourceHref,
	sourceLabel,
} from "./view.ts";
// oxlint-disable-next-line import/no-unassigned-import -- a stylesheet, bundled by Vite
import "./skills.css";

type Status = { message: string; tone: "info" | "success" | "error" } | null;

const LIMITS_HINT = `Up to ${EXTENSION_LIMITS.skillFiles} files, ${formatBytes(EXTENSION_LIMITS.skillFileBytes)} each and ${formatBytes(EXTENSION_LIMITS.skillTotalBytes)} in total.`;

interface CardProps {
	skill: SkillSummary;
	busy: boolean;
	confirming: boolean;
	onToggle(enabled: boolean): void;
	onEdit(): void;
	onDelete(): void;
	onConfirm(confirm: boolean): void;
}

const SkillCard = ({
	skill,
	busy,
	confirming,
	onToggle,
	onEdit,
	onDelete,
	onConfirm,
}: CardProps) => {
	const href = sourceHref(skill.source);
	return (
		<article className="eda-card" data-disabled={skill.enabled ? undefined : ""}>
			<div className="eda-skills__head">
				<h4 className="eda-card__title eda-skills__name">{skill.name}</h4>
				{!skill.enabled && <span className="eda-badge">Off</span>}
			</div>
			<p className="eda-skills__description">{skill.description}</p>
			<dl className="eda-skills__meta">
				<div>
					<dt>Source</dt>
					<dd>
						{href === null ? (
							sourceLabel(skill.source)
						) : (
							<a href={href} target="_blank" rel="noopener noreferrer">
								{sourceLabel(skill.source)}
							</a>
						)}
					</dd>
				</div>
				<div>
					<dt>Size</dt>
					<dd>{formatBytes(skill.bytes)}</dd>
				</div>
				{skill.allowedTools.length > 0 && (
					<div>
						<dt>Allowed tools (shown, not enforced)</dt>
						<dd>{skill.allowedTools.join(", ")}</dd>
					</div>
				)}
				{skill.bundleId !== null && (
					<div>
						<dt>Bundle</dt>
						<dd>Installed with a bundle; it's active only while the bundle is on.</dd>
					</div>
				)}
			</dl>
			{skill.filePaths.length > 0 && (
				<details className="eda-skills__files">
					<summary>
						{skill.filePaths.length} reference {skill.filePaths.length === 1 ? "file" : "files"}
					</summary>
					<ul>
						{skill.filePaths.map((path) => (
							<li key={path}>
								<code>{path}</code>
							</li>
						))}
					</ul>
				</details>
			)}
			<ToggleField
				label={`Use ${skill.name} in chats`}
				checked={skill.enabled}
				disabled={busy}
				onChange={onToggle}
			/>
			<div className="eda-actions">
				{confirming ? (
					<>
						<button
							type="button"
							className="eda-button eda-button--primary"
							disabled={busy}
							onClick={onDelete}
						>
							Delete {skill.name}
						</button>
						<button type="button" className="eda-button" onClick={() => onConfirm(false)}>
							Keep it
						</button>
					</>
				) : (
					<>
						<button type="button" className="eda-button" disabled={busy} onClick={onEdit}>
							Edit
						</button>
						<button
							type="button"
							className="eda-button"
							disabled={busy}
							onClick={() => onConfirm(true)}
						>
							Delete
						</button>
					</>
				)}
			</div>
		</article>
	);
};

const SkillsSection = ({ headingId }: SettingsSectionProps) => {
	const callRoute = useMemo(() => createRouteClient(), []);
	const [skills, setSkills] = useState<readonly SkillSummary[] | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [skillMd, setSkillMd] = useState("");
	const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
	const [editorError, setEditorError] = useState<string | null>(null);
	const [url, setUrl] = useState("");
	const [urlError, setUrlError] = useState<string | null>(null);
	const [status, setStatus] = useState<Status>(null);
	const [busy, setBusy] = useState(false);
	const [confirming, setConfirming] = useState<string | null>(null);
	const editorRef = useRef<HTMLFormElement>(null);
	const listHeading = useRef<HTMLHeadingElement>(null);

	const fetchList = useCallback(
		() => callRoute(EXTENSION_ROUTES.skills, { method: "GET" }, skillsSchema),
		[callRoute],
	);
	const applyList = useCallback((result: Awaited<ReturnType<typeof fetchList>>) => {
		if (result.ok) {
			setSkills(result.value);
			setLoadError(null);
		} else {
			setLoadError(result.message);
		}
	}, []);
	const load = useCallback(async () => applyList(await fetchList()), [fetchList, applyList]);

	useEffect(() => {
		let live = true;
		void fetchList().then((result) => {
			if (live) applyList(result);
		});
		return () => {
			live = false;
		};
	}, [fetchList, applyList]);

	const resetEditor = () => {
		setSkillMd("");
		setEditing(null);
		setEditorError(null);
	};

	const save = async (event: FormEvent) => {
		event.preventDefault();
		if (skillMd.trim() === "") {
			setEditorError("Paste a SKILL.md.");
			return;
		}
		setBusy(true);
		const result = await callRoute(
			EXTENSION_ROUTES.skills,
			{ body: editing === null ? { skillMd } : { id: editing.id, skillMd } },
			skillSummarySchema,
		);
		setBusy(false);
		if (!result.ok) {
			setEditorError(result.message);
			setStatus({ message: "The skill wasn't saved.", tone: "error" });
			return;
		}
		setStatus({
			message: `${editing === null ? "Added" : "Saved"} ${result.value.name}.`,
			tone: "success",
		});
		resetEditor();
		await load();
	};

	const importSkill = async (event: FormEvent) => {
		event.preventDefault();
		if (url.trim() === "") {
			setUrlError("Enter a GitHub URL.");
			return;
		}
		setBusy(true);
		setUrlError(null);
		setStatus({ message: "Importing…", tone: "info" });
		const result = await callRoute(
			EXTENSION_ROUTES.skillsImport,
			{ body: { url: url.trim() } },
			importResultSchema,
		);
		setBusy(false);
		if (!result.ok) {
			setUrlError(result.message);
			setStatus({ message: "Nothing was imported.", tone: "error" });
			return;
		}
		setStatus({
			message: importMessage(result.value.skill.name, result.value.skipped),
			tone: "success",
		});
		setUrl("");
		await load();
	};

	const toggle = async (skill: SkillSummary, enabled: boolean) => {
		setBusy(true);
		const result = await callRoute(
			EXTENSION_ROUTES.skills,
			{ body: { id: skill.id, enabled } },
			skillSummarySchema,
		);
		setBusy(false);
		setStatus(
			result.ok
				? { message: `${skill.name} is ${enabled ? "on" : "off"}.`, tone: "success" }
				: { message: result.message, tone: "error" },
		);
		await load();
	};

	const edit = async (skill: SkillSummary) => {
		setBusy(true);
		const result = await callRoute(
			EXTENSION_ROUTES.skillsGet,
			{ body: { id: skill.id } },
			skillRecordSchema,
		);
		setBusy(false);
		if (!result.ok) {
			setStatus({ message: result.message, tone: "error" });
			return;
		}
		setEditing({ id: skill.id, name: skill.name });
		setSkillMd(editorText(result.value));
		setEditorError(null);
		editorRef.current?.scrollIntoView({ block: "start" });
		editorRef.current?.querySelector("textarea")?.focus();
	};

	const remove = async (skill: SkillSummary) => {
		setBusy(true);
		const result = await callRoute(
			EXTENSION_ROUTES.skillsDelete,
			{ body: { id: skill.id } },
			deletedSchema,
		);
		setBusy(false);
		setConfirming(null);
		setStatus(
			result.ok
				? { message: `Deleted ${skill.name}.`, tone: "success" }
				: { message: result.message, tone: "error" },
		);
		if (editing?.id === skill.id) resetEditor();
		await load();
		// The card and its buttons are gone; the list heading is the nearest stable place.
		if (result.ok) requestAnimationFrame(() => listHeading.current?.focus());
	};

	return (
		<section className="eda-section" aria-labelledby={headingId}>
			<SectionHeader
				headingId={headingId}
				title="Skills"
				description={
					<p>
						Instructions in the Agent Skills SKILL.md format. Each chat lists the enabled skills'
						names and descriptions, and the assistant loads a skill's text and files when one
						applies. Skills are text only.
					</p>
				}
			/>
			<StatusLine message={status?.message ?? null} tone={status?.tone ?? "info"} />

			<div className="eda-skills__forms">
				<form ref={editorRef} className="eda-card eda-skills__form" onSubmit={save} noValidate>
					<h3 className="eda-skills__subtitle">
						{editing === null ? "Add a skill" : `Edit ${editing.name}`}
					</h3>
					<TextAreaField
						label="SKILL.md"
						hint="Front matter with name and description between --- lines, then the instructions. Editing keeps the skill's files."
						value={skillMd}
						onChange={(value) => {
							setSkillMd(value);
							setEditorError(null);
						}}
						error={editorError}
						rows={14}
						code
					/>
					<div className="eda-actions">
						<button type="submit" className="eda-button eda-button--primary" disabled={busy}>
							{editing === null ? "Add skill" : "Save skill"}
						</button>
						{editing === null && skillMd === "" && (
							<button
								type="button"
								className="eda-button"
								onClick={() => setSkillMd(SKILL_TEMPLATE)}
							>
								Start from an example
							</button>
						)}
						{editing !== null && (
							<button type="button" className="eda-button" onClick={resetEditor}>
								Cancel editing
							</button>
						)}
					</div>
				</form>

				<form className="eda-card eda-skills__form" onSubmit={importSkill} noValidate>
					<h3 className="eda-skills__subtitle">Import from GitHub</h3>
					<TextField
						label="GitHub URL"
						type="url"
						hint={`A public folder with a SKILL.md, or the SKILL.md itself. ${LIMITS_HINT}`}
						placeholder="https://github.com/owner/repo/tree/main/skill-name"
						value={url}
						onChange={(value) => {
							setUrl(value);
							setUrlError(null);
						}}
						error={urlError}
					/>
					<div className="eda-actions">
						<button type="submit" className="eda-button eda-button--primary" disabled={busy}>
							Import skill
						</button>
					</div>
				</form>
			</div>

			<h3 ref={listHeading} tabIndex={-1} className="eda-skills__subtitle">
				{skills === null ? "Skills" : `Skills (${skills.length})`}
			</h3>
			{loadError !== null ? (
				<div className="eda-notice" role="alert">
					<p>{loadError}</p>
					<div className="eda-actions">
						<button type="button" className="eda-button" onClick={() => void load()}>
							Try again
						</button>
					</div>
				</div>
			) : skills === null ? (
				<p className="eda-loading" role="status">
					Loading skills…
				</p>
			) : skills.length === 0 ? (
				<p className="eda-hint">No skills yet.</p>
			) : (
				<ul className="eda-list">
					{skills.map((skill) => (
						<li key={skill.id}>
							<SkillCard
								skill={skill}
								busy={busy}
								confirming={confirming === skill.id}
								onToggle={(enabled) => void toggle(skill, enabled)}
								onEdit={() => void edit(skill)}
								onDelete={() => void remove(skill)}
								onConfirm={(confirm) => setConfirming(confirm ? skill.id : null)}
							/>
						</li>
					))}
				</ul>
			)}
		</section>
	);
};

export default SkillsSection;
