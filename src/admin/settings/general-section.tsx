/**
 * Assistant settings: provider, model, gateway, base URL, key storage, extra
 * instructions and the minimum role. The key field is write-only: it starts
 * empty, is sent once on save, and is cleared afterwards. The page only ever
 * sees the key's status.
 */
import { useEffect, useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createAdminApi } from "../api.ts";
import type { ApiResult } from "../api.ts";
import {
	KEY_STORE_LABELS,
	MODEL_SUGGESTIONS,
	PROVIDER_LABELS,
	ROLE_LABELS,
	changeProvider,
	describeKeyStatus,
	effectiveKeyStore,
	firstErrorField,
	formFromView,
	keyError,
	keyStoreChoices,
	needsKey,
	roleChoices,
	supportsGatewayKey,
	toSettings,
	usesBaseURL,
} from "../settings-form.ts";
import type { FieldErrors, SettingsField, SettingsFormState } from "../settings-form.ts";
import { DEFAULT_CODE_PATHS, PROVIDERS } from "../../types.ts";
import type { KeyStatus, KeyStore, Provider, RoleName, SettingsView } from "../../types.ts";
import { SectionHeader } from "./fields.tsx";
import type { SettingsSectionProps } from "./sections.ts";

const api = createAdminApi();

type SaveState =
	| { kind: "idle" }
	| { kind: "saving" }
	| { kind: "saved"; text: string }
	| { kind: "failed"; text: string };

const Field = ({
	id,
	label,
	hint,
	error,
	children,
}: {
	id: string;
	label: string;
	hint?: string;
	error?: string | undefined;
	children: ReactNode;
}) => (
	<div className="eda-field" data-invalid={error ? "" : undefined}>
		<label className="eda-label" htmlFor={id}>
			{label}
		</label>
		{children}
		{hint && (
			<p className="eda-hint" id={`${id}-hint`}>
				{hint}
			</p>
		)}
		{error && (
			<p className="eda-field__error" id={`${id}-error`}>
				{error}
			</p>
		)}
	</div>
);

const describedBy = (id: string, hint: boolean, error: string | undefined): string | undefined =>
	[hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;

const KeyStatusLine = ({ status }: { status: KeyStatus }) => {
	const view = describeKeyStatus(status);
	return (
		<p className="eda-key-status" data-set={status.set ? "" : undefined}>
			<strong>{view.label}</strong>
			{view.store && <span> · {view.store}</span>}
			{view.updatedAt && (
				<span>
					{" "}
					· updated{" "}
					<time dateTime={view.updatedAt}>{new Date(view.updatedAt).toLocaleString()}</time>
				</span>
			)}
		</p>
	);
};

const SettingsForm = ({ initial }: { initial: SettingsView }) => {
	const [view, setView] = useState(initial);
	const [form, setForm] = useState<SettingsFormState>(() => formFromView(initial));
	const [key, setKey] = useState("");
	const [errors, setErrors] = useState<FieldErrors & { key?: string }>({});
	const [save, setSave] = useState<SaveState>({ kind: "idle" });
	const base = useId();
	const id = (field: SettingsField | "key") => `${base}-${field}`;

	const context = {
		cloudflareConfigured: view.cloudflareConfigured,
		minRoleFloor: view.minRoleFloor,
	};
	const stores = keyStoreChoices(form, view.cloudflareConfigured);
	const chosenStore = effectiveKeyStore(form, view.cloudflareConfigured);
	const roles = roleChoices(view.minRoleFloor);
	const keyed = needsKey(form.provider);
	const update = (patch: Partial<SettingsFormState>) => setForm((f) => ({ ...f, ...patch }));

	// Live regions only announce a change, so a repeated message is cleared first.
	const announce = (next: Extract<SaveState, { kind: "saved" | "failed" }>) => {
		setSave({ kind: "idle" });
		window.setTimeout(() => setSave(next), 50);
	};

	const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const result = toSettings(form, context);
		const trimmedKey = key.trim();
		const keyProblem = keyed && trimmedKey !== "" ? keyError(trimmedKey) : null;
		const nextErrors = {
			...(result.ok ? {} : result.errors),
			...(keyProblem ? { key: keyProblem } : {}),
		};
		setErrors(nextErrors);
		if (!result.ok || keyProblem) {
			const field = firstErrorField(nextErrors);
			if (field !== null) document.getElementById(id(field))?.focus();
			announce({ kind: "failed", text: "Check the highlighted fields." });
			return;
		}
		setSave({ kind: "saving" });
		const saved: ApiResult<SettingsView> = await api.saveSettings(result.value);
		if (!saved.ok) {
			announce({ kind: "failed", text: saved.message });
			return;
		}
		setView(saved.value);
		setForm(formFromView(saved.value));
		if (!keyed || trimmedKey === "") {
			announce({ kind: "saved", text: "Settings saved." });
			return;
		}
		const keyResult = await api.saveKey(trimmedKey);
		setKey("");
		if (!keyResult.ok) {
			announce({
				kind: "failed",
				text: `Settings saved, but the key wasn't: ${keyResult.message}`,
			});
			return;
		}
		setView((v) => ({ ...v, key: keyResult.value }));
		announce({ kind: "saved", text: "Settings and key saved." });
	};

	const modelListId = id("model") + "-list";
	const savedProvider = view.settings?.provider ?? null;

	return (
		<form className="eda-form" onSubmit={onSubmit} noValidate>
			<fieldset className="eda-fieldset">
				<legend className="eda-legend">Model</legend>
				<div className="eda-grid">
					<Field id={id("provider")} label="Provider">
						<select
							id={id("provider")}
							className="eda-input"
							value={form.provider}
							onChange={(e) => setForm((f) => changeProvider(f, e.target.value as Provider))}
						>
							{PROVIDERS.map((p) => (
								<option key={p} value={p}>
									{PROVIDER_LABELS[p]}
								</option>
							))}
						</select>
					</Field>
					<Field
						id={id("model")}
						label="Model"
						hint="The provider's model ID. Pick a suggestion or type another."
						error={errors.model}
					>
						<input
							id={id("model")}
							className="eda-input"
							type="text"
							list={modelListId}
							autoComplete="off"
							spellCheck={false}
							required
							value={form.model}
							onChange={(e) => update({ model: e.target.value })}
							aria-invalid={errors.model ? true : undefined}
							aria-describedby={describedBy(id("model"), true, errors.model)}
						/>
						<datalist id={modelListId}>
							{MODEL_SUGGESTIONS[form.provider].map((m) => (
								<option key={m} value={m} />
							))}
						</datalist>
					</Field>
					<Field
						id={id("gateway")}
						label="AI Gateway ID"
						hint={
							supportsGatewayKey(form.provider) || form.provider === "workers-ai"
								? "Optional. Routes requests through this AI Gateway for logs, caching and limits."
								: "Optional."
						}
						error={errors.gateway}
					>
						<input
							id={id("gateway")}
							className="eda-input"
							type="text"
							autoComplete="off"
							spellCheck={false}
							value={form.gateway}
							onChange={(e) => update({ gateway: e.target.value })}
							aria-invalid={errors.gateway ? true : undefined}
							aria-describedby={describedBy(id("gateway"), true, errors.gateway)}
						/>
					</Field>
					{usesBaseURL(form.provider) && (
						<Field
							id={id("baseURL")}
							label="Base URL"
							hint="The endpoint's OpenAI-compatible API root, for example https://example.com/v1."
							error={errors.baseURL}
						>
							<input
								id={id("baseURL")}
								className="eda-input"
								type="url"
								inputMode="url"
								autoComplete="off"
								spellCheck={false}
								required
								value={form.baseURL}
								onChange={(e) => update({ baseURL: e.target.value })}
								aria-invalid={errors.baseURL ? true : undefined}
								aria-describedby={describedBy(id("baseURL"), true, errors.baseURL)}
							/>
						</Field>
					)}
				</div>
			</fieldset>

			{keyed && (
				<fieldset className="eda-fieldset">
					<legend className="eda-legend">API key</legend>
					<KeyStatusLine status={view.key} />
					{view.keyError !== undefined && (
						<p className="eda-error" role="status">
							{view.keyError}
						</p>
					)}
					{savedProvider !== null && savedProvider !== form.provider && (
						<p className="eda-hint">The status above is for the saved provider.</p>
					)}
					<div className="eda-grid">
						{stores.length > 1 ? (
							<div className="eda-field" role="radiogroup" aria-labelledby={id("keyStore")}>
								<span className="eda-label" id={id("keyStore")}>
									Store the key in
								</span>
								{stores.map((store: KeyStore) => (
									<label key={store} className="eda-choice">
										<input
											type="radio"
											name={id("keyStore")}
											value={store}
											checked={chosenStore === store}
											onChange={() => update({ keyStore: store })}
										/>
										<span>{KEY_STORE_LABELS[store]}</span>
									</label>
								))}
							</div>
						) : (
							<p className="eda-hint">Key storage: {KEY_STORE_LABELS[stores[0] ?? "settings"]}.</p>
						)}
						<Field
							id={id("key")}
							label={view.key.set ? "Replace the key" : "Key"}
							hint="Write-only. The key is never shown again after saving."
							error={errors.key}
						>
							<input
								id={id("key")}
								className="eda-input"
								type="password"
								// "off" is ignored for passwords; "new-password" stops autofill and save prompts.
								autoComplete="new-password"
								data-1p-ignore=""
								data-lpignore="true"
								spellCheck={false}
								value={key}
								onChange={(e) => setKey(e.target.value)}
								aria-invalid={errors.key ? true : undefined}
								aria-describedby={describedBy(id("key"), true, errors.key)}
							/>
						</Field>
					</div>
				</fieldset>
			)}

			<fieldset className="eda-fieldset">
				<legend className="eda-legend">Behaviour and access</legend>
				<div className="eda-grid">
					<Field
						id={id("minRole")}
						label="Who can use the assistant"
						hint={
							roles.length < 5
								? `This role and the roles above it. This site allows ${ROLE_LABELS[view.minRoleFloor]} and above.`
								: "This role and the roles above it."
						}
						error={errors.minRole}
					>
						<select
							id={id("minRole")}
							className="eda-input"
							value={form.minRole}
							onChange={(e) => update({ minRole: e.target.value as RoleName })}
							aria-invalid={errors.minRole ? true : undefined}
							aria-describedby={describedBy(id("minRole"), true, errors.minRole)}
						>
							{roles.map((r) => (
								<option key={r} value={r}>
									{ROLE_LABELS[r]}
								</option>
							))}
						</select>
					</Field>
					<div className="eda-span">
						<Field
							id={id("systemPrompt")}
							label="Extra instructions"
							hint="Added to the assistant's instructions, for example house style or tone."
							error={errors.systemPrompt}
						>
							<textarea
								id={id("systemPrompt")}
								className="eda-input eda-textarea"
								rows={6}
								maxLength={8000}
								value={form.systemPrompt}
								onChange={(e) => update({ systemPrompt: e.target.value })}
								aria-invalid={errors.systemPrompt ? true : undefined}
								aria-describedby={describedBy(id("systemPrompt"), true, errors.systemPrompt)}
							/>
						</Field>
					</div>
					<div className="eda-span">
						<Field
							id={id("codePaths")}
							label="Paths code proposals may change"
							hint={`One pattern per line. * matches within a folder, ** across folders. Package files, lockfiles, build and agent config, CI, scripts/ and root dotfiles are always refused. Default: ${DEFAULT_CODE_PATHS.join(", ")}.`}
							error={errors.codePaths}
						>
							<textarea
								id={id("codePaths")}
								className="eda-input eda-textarea eda-textarea--code"
								rows={4}
								spellCheck={false}
								value={form.codePaths}
								onChange={(e) => update({ codePaths: e.target.value })}
								aria-invalid={errors.codePaths ? true : undefined}
								aria-describedby={describedBy(id("codePaths"), true, errors.codePaths)}
							/>
						</Field>
					</div>
				</div>
			</fieldset>

			<div className="eda-actions">
				<button
					type="submit"
					className="eda-button eda-button--primary"
					disabled={save.kind === "saving"}
				>
					{save.kind === "saving" ? "Saving…" : "Save settings"}
				</button>
				<p className="eda-hint" role="status">
					{save.kind === "saved" ? save.text : ""}
				</p>
				<p className="eda-error" role="alert">
					{save.kind === "failed" ? save.text : ""}
				</p>
			</div>
		</form>
	);
};

export interface GeneralSectionProps extends SettingsSectionProps {
	/** The settings the shell already loaded; the section loads them itself without it. */
	initial?: SettingsView;
}

const GeneralSection = ({ headingId, initial }: GeneralSectionProps) => {
	const [loaded, setLoaded] = useState<ApiResult<SettingsView> | null>(
		initial === undefined ? null : { ok: true, value: initial },
	);
	// Loads whenever nothing is loaded: on mount without `initial`, and after Try again.
	const loading = loaded === null;
	useEffect(() => {
		if (!loading) return undefined;
		let live = true;
		void api.getSettings().then((result) => {
			if (live) setLoaded(result);
		});
		return () => {
			live = false;
		};
	}, [loading]);

	return (
		<div className="eda-section">
			<SectionHeader
				headingId={headingId}
				title="General"
				description={
					<p className="eda-hint">
						Provider, model, API key, instructions and who can use the assistant.
					</p>
				}
			/>
			{loaded === null && (
				<p className="eda-loading" role="status">
					Loading settings…
				</p>
			)}
			{loaded !== null && !loaded.ok && (
				<div className="eda-notice" role="alert">
					<h3 className="eda-notice__title">Couldn't load the settings</h3>
					<p>{loaded.message}</p>
					<div className="eda-actions">
						<button type="button" className="eda-button" onClick={() => setLoaded(null)}>
							Try again
						</button>
					</div>
				</div>
			)}
			{loaded?.ok && <SettingsForm initial={loaded.value} />}
		</div>
	);
};

export default GeneralSection;
