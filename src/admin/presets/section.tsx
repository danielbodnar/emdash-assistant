/**
 * Presets section of the Assistant settings page: the list of presets, a
 * form to add or edit one, and per-preset enable and delete.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { EXTENSION_ROUTES, presetRecordSchema, type PresetRecord } from "../../types.ts";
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
	EMPTY_PRESET_FORM,
	fieldOfError,
	presetBody,
	presetFormFrom,
	promptPreview,
	type PresetField,
	type PresetForm,
} from "./view.ts";
// oxlint-disable-next-line import/no-unassigned-import -- a stylesheet, bundled by Vite
import "./presets.css";

const presetsSchema = z.array(presetRecordSchema);
const deletedSchema = z.object({ deleted: z.boolean() });

type Status = { message: string; tone: "info" | "success" | "error" } | null;

interface CardProps {
	preset: PresetRecord;
	busy: boolean;
	confirming: boolean;
	onToggle(enabled: boolean): void;
	onEdit(): void;
	onDelete(): void;
	onConfirm(confirm: boolean): void;
}

const PresetCard = ({
	preset,
	busy,
	confirming,
	onToggle,
	onEdit,
	onDelete,
	onConfirm,
}: CardProps) => (
	<article className="eda-card" data-disabled={preset.enabled ? undefined : ""}>
		<div className="eda-presets__head">
			<h4 className="eda-card__title eda-presets__command">/{preset.command}</h4>
			{!preset.enabled && <span className="eda-badge">Off</span>}
		</div>
		<p className="eda-presets__label">{preset.label}</p>
		{preset.description !== "" && <p className="eda-hint">{preset.description}</p>}
		<p className="eda-presets__prompt">{promptPreview(preset.prompt)}</p>
		{(preset.skills.length > 0 || preset.tools.length > 0 || preset.bundleId !== null) && (
			<ul className="eda-presets__meta" aria-label="Hints">
				{preset.skills.map((skill) => (
					<li key={`skill-${skill}`} className="eda-badge">
						Skill: {skill}
					</li>
				))}
				{preset.tools.map((tool) => (
					<li key={`tool-${tool}`} className="eda-badge">
						Tool: {tool}
					</li>
				))}
				{preset.bundleId !== null && <li className="eda-badge">From a bundle</li>}
			</ul>
		)}
		<ToggleField
			label={`Offer /${preset.command} in the chat`}
			checked={preset.enabled}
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
						Delete /{preset.command}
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

const PresetsSection = ({ headingId }: SettingsSectionProps) => {
	const callRoute = useMemo(() => createRouteClient(), []);
	const [presets, setPresets] = useState<readonly PresetRecord[] | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [form, setForm] = useState<PresetForm>(EMPTY_PRESET_FORM);
	const [editing, setEditing] = useState<PresetRecord | null>(null);
	const [errors, setErrors] = useState<Partial<Record<PresetField, string>>>({});
	const [status, setStatus] = useState<Status>(null);
	const [busy, setBusy] = useState(false);
	const [confirming, setConfirming] = useState<string | null>(null);
	const formRef = useRef<HTMLFormElement>(null);
	const listHeading = useRef<HTMLHeadingElement>(null);

	const fetchList = useCallback(
		() => callRoute(EXTENSION_ROUTES.presets, { method: "GET" }, presetsSchema),
		[callRoute],
	);
	const applyList = useCallback((result: Awaited<ReturnType<typeof fetchList>>) => {
		if (result.ok) {
			setPresets(result.value);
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

	const set =
		<K extends keyof PresetForm>(key: K) =>
		(value: PresetForm[K]) => {
			setForm((current) => ({ ...current, [key]: value }));
			if (key !== "enabled") setErrors((current) => ({ ...current, [key]: undefined }));
		};

	const reset = () => {
		setForm(EMPTY_PRESET_FORM);
		setEditing(null);
		setErrors({});
	};

	const save = async (event: FormEvent) => {
		event.preventDefault();
		setBusy(true);
		setErrors({});
		const result = await callRoute(
			EXTENSION_ROUTES.presets,
			{ body: presetBody(form, editing?.id ?? null) },
			presetRecordSchema,
		);
		setBusy(false);
		if (!result.ok) {
			const { field, message } = fieldOfError(result.message);
			if (field !== null) setErrors({ [field]: message });
			setStatus({
				message: field === null ? message : "The preset wasn't saved. Check the marked field.",
				tone: "error",
			});
			return;
		}
		setStatus({
			message: `${editing === null ? "Added" : "Saved"} /${result.value.command}.`,
			tone: "success",
		});
		reset();
		await load();
	};

	const toggle = async (preset: PresetRecord, enabled: boolean) => {
		setBusy(true);
		const result = await callRoute(
			EXTENSION_ROUTES.presets,
			{ body: { id: preset.id, enabled } },
			presetRecordSchema,
		);
		setBusy(false);
		setStatus(
			result.ok
				? {
						message: `/${preset.command} is ${enabled ? "offered" : "no longer offered"} in the chat.`,
						tone: "success",
					}
				: { message: result.message, tone: "error" },
		);
		// The editor open on this preset follows the switch, so saving it doesn't undo the change.
		if (result.ok && editing?.id === preset.id) {
			setForm((current) => ({ ...current, enabled }));
		}
		await load();
	};

	const remove = async (preset: PresetRecord) => {
		setBusy(true);
		const result = await callRoute(
			EXTENSION_ROUTES.presetsDelete,
			{ body: { id: preset.id } },
			deletedSchema,
		);
		setBusy(false);
		setConfirming(null);
		setStatus(
			result.ok
				? { message: `Deleted /${preset.command}.`, tone: "success" }
				: { message: result.message, tone: "error" },
		);
		if (editing?.id === preset.id) reset();
		await load();
		// The card and its buttons are gone; the list heading is the nearest stable place.
		if (result.ok) requestAnimationFrame(() => listHeading.current?.focus());
	};

	const edit = (preset: PresetRecord) => {
		setEditing(preset);
		setForm(presetFormFrom(preset));
		setErrors({});
		formRef.current?.scrollIntoView({ block: "start" });
		formRef.current?.querySelector("input")?.focus();
	};

	return (
		<section className="eda-section" aria-labelledby={headingId}>
			<SectionHeader
				headingId={headingId}
				title="Presets"
				description={
					<p>
						Slash commands for the chat. Typing / at the start of a message offers the enabled
						presets, and choosing one puts its prompt in the message box to edit and send. Skill and
						tool hints only suggest; they don't grant access.
					</p>
				}
			/>
			<StatusLine message={status?.message ?? null} tone={status?.tone ?? "info"} />

			<form ref={formRef} className="eda-card eda-presets__form" onSubmit={save} noValidate>
				<h3 className="eda-presets__subtitle">
					{editing === null ? "Add a preset" : `Edit /${editing.command}`}
				</h3>
				<div className="eda-fields">
					<TextField
						label="Command"
						hint="Lowercase letters, digits and dashes, typed after /."
						value={form.command}
						onChange={set("command")}
						error={errors.command ?? null}
						placeholder="draft-newsletter"
						required
					/>
					<TextField
						label="Label"
						hint="Shown next to the command in the menu."
						value={form.label}
						onChange={set("label")}
						error={errors.label ?? null}
						required
					/>
				</div>
				<TextField
					label="Description"
					hint="Optional. For admins reading this list."
					value={form.description}
					onChange={set("description")}
					error={errors.description ?? null}
				/>
				<TextAreaField
					label="Prompt"
					hint="Put in the message box as written. The person can edit it before sending."
					value={form.prompt}
					onChange={set("prompt")}
					error={errors.prompt ?? null}
					rows={6}
				/>
				<div className="eda-fields">
					<TextField
						label="Skills to suggest"
						hint="Skill names, separated by commas or spaces."
						value={form.skills}
						onChange={set("skills")}
						error={errors.skills ?? null}
					/>
					<TextField
						label="Tools to suggest"
						hint="Tool names, separated by commas or spaces."
						value={form.tools}
						onChange={set("tools")}
						error={errors.tools ?? null}
					/>
				</div>
				<ToggleField
					label="Offer it in the chat"
					checked={form.enabled}
					onChange={set("enabled")}
				/>
				<div className="eda-actions">
					<button type="submit" className="eda-button eda-button--primary" disabled={busy}>
						{editing === null ? "Add preset" : "Save preset"}
					</button>
					{editing !== null && (
						<button type="button" className="eda-button" onClick={reset}>
							Cancel editing
						</button>
					)}
				</div>
			</form>

			<h3 ref={listHeading} tabIndex={-1} className="eda-presets__subtitle">
				{presets === null ? "Presets" : `Presets (${presets.length})`}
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
			) : presets === null ? (
				<p className="eda-loading" role="status">
					Loading presets…
				</p>
			) : presets.length === 0 ? (
				<p className="eda-hint">No presets yet.</p>
			) : (
				<ul className="eda-list">
					{presets.map((preset) => (
						<li key={preset.id}>
							<PresetCard
								preset={preset}
								busy={busy}
								confirming={confirming === preset.id}
								onToggle={(enabled) => void toggle(preset, enabled)}
								onEdit={() => edit(preset)}
								onDelete={() => void remove(preset)}
								onConfirm={(confirm) => setConfirming(confirm ? preset.id : null)}
							/>
						</li>
					))}
				</ul>
			)}
		</section>
	);
};

export default PresetsSection;
