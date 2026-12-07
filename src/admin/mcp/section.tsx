/**
 * MCP servers section of the Assistant settings page.
 *
 * Lists the configured servers and edits one at a time: its details, its
 * write-only key, and which of its tools the chat may use. "Test connection"
 * connects with the saved settings and lists the server's tools; each can be
 * allowed, and an allowed tool can be marked read-only so it runs without
 * approval. The server's own read-only hint is shown but never trusted.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { EXTENSION_ROUTES, type McpServerView, type McpToolInfo } from "../../types.ts";
import type { ApiResult } from "../api.ts";
import { createRouteClient, type CallRoute } from "../settings/client.ts";
import {
	SecretField,
	SectionHeader,
	SelectField,
	StatusLine,
	TextField,
	ToggleField,
} from "../settings/fields.tsx";
import type { SettingsSectionProps } from "../settings/sections.ts";
import {
	TRANSPORT_OPTIONS,
	emptyMcpForm,
	firstErrorField,
	formErrors,
	formFromServer,
	keyLine,
	mcpDeleteResultSchema,
	mcpServerListSchema,
	mcpServerViewSchema,
	mcpTestResultSchema,
	secretStatusSchema,
	serverSummary,
	setToolPolicy,
	toolRows,
	upsertBody,
	type McpForm,
	type McpFormErrors,
	type ToolRow,
} from "./form.ts";
// oxlint-disable-next-line import/no-unassigned-import -- a stylesheet, bundled by Vite
import "./mcp.css";

type Tone = "info" | "success" | "error";
interface Status {
	message: string | null;
	tone: Tone;
}

const quiet: Status = { message: null, tone: "info" };

const listServers = (call: CallRoute): Promise<ApiResult<McpServerView[]>> =>
	call(EXTENSION_ROUTES.mcpServers, { method: "GET" }, mcpServerListSchema);

const saveServer = (call: CallRoute, form: McpForm): Promise<ApiResult<McpServerView>> =>
	call(EXTENSION_ROUTES.mcpServers, { body: upsertBody(form) }, mcpServerViewSchema);

// ── Tool allowlist ─────────────────────────────────────────────────────────

interface ToolListProps {
	rows: readonly ToolRow[];
	tested: boolean;
	disabled: boolean;
	onChange(name: string, change: { allowed?: boolean; readOnly?: boolean }): void;
}

const ToolList = ({ rows, tested, disabled, onChange }: ToolListProps) => {
	if (rows.length === 0) {
		return (
			<p className="eda-hint">
				{tested
					? "The server lists no tools."
					: "No tools allowed yet. Test the connection to list the server's tools."}
			</p>
		);
	}
	return (
		<ul className="eda-mcp__tools">
			{rows.map((row) => (
				<li key={row.name} className="eda-mcp__tool" data-allowed={row.allowed ? "" : undefined}>
					<div className="eda-mcp__tool-text">
						<p className="eda-mcp__tool-name">
							<code>{row.name}</code>
							{row.readOnlyHint && (
								<span className="eda-mcp__tag" title="Shown for reference. Approval still applies.">
									Server says read-only
								</span>
							)}
							{!row.listed && <span className="eda-mcp__tag">Not listed by the server</span>}
						</p>
						{row.description !== "" && (
							<p className="eda-mcp__tool-description">{row.description}</p>
						)}
					</div>
					<div className="eda-mcp__tool-choices">
						<label className="eda-choice">
							<input
								type="checkbox"
								className="eda-check"
								checked={row.allowed}
								disabled={disabled}
								onChange={(event) => onChange(row.name, { allowed: event.currentTarget.checked })}
							/>
							Allow<span className="eda-visually-hidden"> {row.name}</span>
						</label>
						<label className="eda-choice">
							<input
								type="checkbox"
								className="eda-check"
								checked={row.readOnly}
								disabled={disabled || !row.allowed}
								onChange={(event) => onChange(row.name, { readOnly: event.currentTarget.checked })}
							/>
							Read-only, no approval<span className="eda-visually-hidden"> for {row.name}</span>
						</label>
					</div>
				</li>
			))}
		</ul>
	);
};

// ── Editor ─────────────────────────────────────────────────────────────────

interface EditorProps {
	call: CallRoute;
	/** The saved server, or null when adding one. */
	saved: McpServerView | null;
	onSaved(server: McpServerView): void;
	onSecret(id: string, secret: McpServerView["secret"]): void;
	onClose(): void;
}

const Editor = ({ call, saved, onSaved, onSecret, onClose }: EditorProps) => {
	const headingId = useId();
	const heading = useRef<HTMLHeadingElement>(null);
	const formRef = useRef<HTMLFormElement>(null);
	const [form, setForm] = useState<McpForm>(() => (saved ? formFromServer(saved) : emptyMcpForm()));
	const [errors, setErrors] = useState<McpFormErrors>({});
	const [busy, setBusy] = useState<"save" | "test" | null>(null);
	const [status, setStatus] = useState<Status>(quiet);
	const [listed, setListed] = useState<McpToolInfo[] | null>(null);
	/** Tools changed in this edit, kept as rows after they're unticked so focus stays put. */
	const [touched, setTouched] = useState<string[]>([]);

	useEffect(() => heading.current?.focus(), []);

	const update = (change: Partial<McpForm>) => {
		setForm((current) => ({ ...current, ...change }));
		setErrors({});
	};

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		const found = formErrors(form);
		setErrors(found);
		if (firstErrorField(found) !== null) {
			setStatus({ message: "Check the highlighted fields.", tone: "error" });
			requestAnimationFrame(() =>
				formRef.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus(),
			);
			return;
		}
		setBusy("save");
		setStatus({ message: "Saving…", tone: "info" });
		const result = await saveServer(call, form);
		setBusy(null);
		if (!result.ok) {
			setStatus({ message: result.message, tone: "error" });
			return;
		}
		setForm(formFromServer(result.value));
		onSaved(result.value);
		const keyDropped = saved?.secret.set === true && !result.value.secret.set;
		setStatus({
			message: keyDropped
				? `Saved ${result.value.name}. The URL moved to another host, so its key was removed.`
				: `Saved ${result.value.name}.`,
			tone: "success",
		});
	};

	const test = async () => {
		if (!saved) return;
		setBusy("test");
		setStatus({ message: "Connecting…", tone: "info" });
		const result = await call(
			EXTENSION_ROUTES.mcpServersTest,
			{ body: { id: saved.id } },
			mcpTestResultSchema,
		);
		setBusy(null);
		if (!result.ok) {
			setStatus({ message: result.message, tone: "error" });
			return;
		}
		setListed(result.value.tools);
		const count = result.value.tools.length;
		setStatus({
			message: `Connected. The server lists ${count === 1 ? "1 tool" : `${count} tools`}. Choose which the assistant may use, then save.`,
			tone: "success",
		});
	};

	const saveKey = async (value: string) => {
		if (!saved) return { ok: false as const, message: "Save the server first." };
		const result = await call(
			EXTENSION_ROUTES.mcpServersSecret,
			{ body: { id: saved.id, value } },
			secretStatusSchema,
		);
		if (!result.ok) return { ok: false as const, message: result.message };
		onSecret(saved.id, result.value);
		return { ok: true as const };
	};

	const rows = toolRows(listed, form.tools, touched);
	const unsavedHeader = (saved?.authHeader ?? "") !== form.authHeader.trim();

	return (
		<section className="eda-card eda-mcp__editor" aria-labelledby={headingId}>
			<h3 id={headingId} ref={heading} tabIndex={-1} className="eda-card__title">
				{saved ? `Edit ${saved.name}` : "Add an MCP server"}
			</h3>
			<form ref={formRef} className="eda-form" noValidate onSubmit={submit}>
				<div className="eda-fields">
					<TextField
						label="Name"
						value={form.name}
						error={errors.name ?? null}
						hint="Lowercase letters, digits and dashes. Tools appear as mcp__<name>__<tool>."
						required
						onChange={(name) => update({ name })}
					/>
					<TextField
						label="URL"
						type="url"
						value={form.url}
						error={errors.url ?? null}
						placeholder="https://mcp.example.com/mcp"
						hint="https only, on a public host."
						required
						onChange={(url) => update({ url })}
					/>
					<SelectField
						label="Transport"
						value={form.transport}
						options={TRANSPORT_OPTIONS}
						error={errors.transport ?? null}
						onChange={(transport) => update({ transport })}
					/>
					<TextField
						label="Auth header"
						value={form.authHeader}
						error={errors.authHeader ?? null}
						placeholder="Authorization"
						hint="Header that carries the key. Leave empty if the server needs none."
						onChange={(authHeader) => update({ authHeader })}
					/>
				</div>
				<TextField
					label="Description"
					value={form.description}
					error={errors.description ?? null}
					hint="For admins. The model doesn't see it."
					onChange={(description) => update({ description })}
				/>
				<ToggleField
					label="Enabled"
					checked={form.enabled}
					hint="The chat connects only to enabled servers."
					onChange={(enabled) => update({ enabled })}
				/>

				<fieldset className="eda-fieldset eda-mcp__tool-set">
					<legend className="eda-legend">Tools</legend>
					<p className="eda-hint">
						Only allowed tools are offered. Every call needs approval in the chat unless you mark
						the tool read-only. A tool the server adds later stays off until you allow it.
					</p>
					<div className="eda-actions">
						<button
							type="button"
							className="eda-button"
							disabled={!saved || busy !== null}
							aria-describedby={saved ? undefined : `${headingId}-test-hint`}
							onClick={() => void test()}
						>
							{busy === "test" ? "Testing…" : "Test connection"}
						</button>
						{!saved && (
							<p className="eda-hint" id={`${headingId}-test-hint`}>
								Save the server to test it.
							</p>
						)}
					</div>
					<ToolList
						rows={rows}
						tested={listed !== null}
						disabled={busy !== null}
						onChange={(name, change) => {
							setTouched((current) => (current.includes(name) ? current : [...current, name]));
							setForm((current) => ({
								...current,
								tools: setToolPolicy(current.tools, name, change),
							}));
						}}
					/>
				</fieldset>

				<div className="eda-actions">
					<button type="submit" className="eda-button eda-button--primary" disabled={busy !== null}>
						{busy === "save" ? "Saving…" : "Save"}
					</button>
					<button type="button" className="eda-button" onClick={onClose}>
						Close
					</button>
				</div>
				<StatusLine message={status.message} tone={status.tone} />
			</form>

			{saved && saved.authHeader !== null && !unsavedHeader ? (
				<SecretField
					label={`Key for the ${saved.authHeader} header`}
					status={saved.secret}
					hint="Write-only. Sent only to this server's host, and removed if the URL moves to another host."
					onSave={saveKey}
				/>
			) : (
				form.authHeader.trim() !== "" && (
					<p className="eda-hint">Save the server, then set the key for its auth header.</p>
				)
			)}
		</section>
	);
};

// ── Server card ────────────────────────────────────────────────────────────

interface CardProps {
	server: McpServerView;
	busy: boolean;
	/** The editor is open on this server. Switching it here would race the editor's save. */
	editing: boolean;
	onEdit(): void;
	onToggle(): void;
	onDelete(): Promise<void>;
}

const ServerCard = ({ server, busy, editing, onEdit, onToggle, onDelete }: CardProps) => {
	const [confirming, setConfirming] = useState(false);
	const confirmRef = useRef<HTMLButtonElement>(null);
	const deleteRef = useRef<HTMLButtonElement>(null);
	const titleId = useId();
	const key = keyLine(server, server.secret);

	useEffect(() => {
		if (confirming) confirmRef.current?.focus();
	}, [confirming]);

	const cancel = () => {
		setConfirming(false);
		requestAnimationFrame(() => deleteRef.current?.focus());
	};

	return (
		<li
			className="eda-card eda-mcp__card"
			data-disabled={server.enabled ? undefined : ""}
			aria-labelledby={titleId}
		>
			<div className="eda-mcp__card-head">
				<h3 id={titleId} className="eda-card__title">
					{server.name}
				</h3>
				<span className="eda-mcp__state" data-on={server.enabled ? "" : undefined}>
					{server.enabled ? "Enabled" : "Disabled"}
				</span>
			</div>
			<p className="eda-mcp__url">{server.url}</p>
			{server.description !== "" && <p className="eda-hint">{server.description}</p>}
			<p className="eda-hint">{serverSummary(server)}</p>
			{key !== null && (
				<p className="eda-mcp__key" data-set={server.secret.set ? "" : undefined}>
					{key}
				</p>
			)}
			{server.bundleId !== null && <p className="eda-hint">Installed by a bundle.</p>}
			{confirming ? (
				<div className="eda-mcp__confirm" role="group" aria-label={`Delete ${server.name}?`}>
					<p>Delete {server.name}? Its key is deleted too.</p>
					<div className="eda-actions">
						<button
							ref={confirmRef}
							type="button"
							className="eda-button eda-mcp__danger"
							disabled={busy}
							onClick={() => void onDelete()}
						>
							Delete server
						</button>
						<button type="button" className="eda-button" onClick={cancel}>
							Cancel
						</button>
					</div>
				</div>
			) : (
				<div className="eda-actions">
					<button type="button" className="eda-button" onClick={onEdit}>
						Edit<span className="eda-visually-hidden"> {server.name}</span>
					</button>
					<button
						type="button"
						className="eda-button"
						disabled={busy || editing}
						title={editing ? "Use the Enabled switch in the editor." : undefined}
						onClick={onToggle}
					>
						{server.enabled ? "Disable" : "Enable"}
						<span className="eda-visually-hidden"> {server.name}</span>
					</button>
					<button
						ref={deleteRef}
						type="button"
						className="eda-button"
						disabled={busy}
						onClick={() => setConfirming(true)}
					>
						Delete<span className="eda-visually-hidden"> {server.name}</span>
					</button>
				</div>
			)}
		</li>
	);
};

// ── Section ────────────────────────────────────────────────────────────────

/** `session` keys the editor, so saving a new server keeps the same editor open. */
type Editing =
	| { kind: "new"; session: number }
	| { kind: "edit"; id: string; session: number }
	| null;

const McpServersSection = ({ headingId }: SettingsSectionProps) => {
	const call = useMemo(() => createRouteClient(), []);
	const addRef = useRef<HTMLButtonElement>(null);
	const [servers, setServers] = useState<McpServerView[] | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [editing, setEditing] = useState<Editing>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [status, setStatus] = useState<Status>(quiet);

	useEffect(() => {
		let live = true;
		void listServers(call).then((result) => {
			if (!live) return;
			setLoadError(result.ok ? null : result.message);
			if (result.ok) setServers(result.value);
		});
		return () => {
			live = false;
		};
	}, [call]);

	const retry = async () => {
		setLoadError(null);
		const result = await listServers(call);
		setLoadError(result.ok ? null : result.message);
		if (result.ok) setServers(result.value);
	};

	const replace = (server: McpServerView) =>
		setServers((current) => {
			const list = current ?? [];
			const next = list.some((item) => item.id === server.id)
				? list.map((item) => (item.id === server.id ? server : item))
				: [...list, server];
			return next.toSorted((a, b) => a.name.localeCompare(b.name));
		});

	const close = () => {
		setEditing(null);
		requestAnimationFrame(() => addRef.current?.focus());
	};

	const toggle = async (server: McpServerView) => {
		setBusyId(server.id);
		const result = await saveServer(call, { ...formFromServer(server), enabled: !server.enabled });
		setBusyId(null);
		if (!result.ok) {
			setStatus({ message: result.message, tone: "error" });
			return;
		}
		replace(result.value);
		setStatus({
			message: `${result.value.name} is ${result.value.enabled ? "enabled" : "disabled"}.`,
			tone: "success",
		});
	};

	const remove = async (server: McpServerView) => {
		setBusyId(server.id);
		const result = await call(
			EXTENSION_ROUTES.mcpServersDelete,
			{ body: { id: server.id } },
			mcpDeleteResultSchema,
		);
		setBusyId(null);
		if (!result.ok) {
			setStatus({ message: result.message, tone: "error" });
			return;
		}
		setServers((current) => (current ?? []).filter((item) => item.id !== server.id));
		if (editing?.kind === "edit" && editing.id === server.id) setEditing(null);
		setStatus({ message: `Deleted ${server.name}.`, tone: "success" });
		requestAnimationFrame(() => addRef.current?.focus());
	};

	const editingServer =
		editing?.kind === "edit" ? (servers?.find((server) => server.id === editing.id) ?? null) : null;

	return (
		<section className="eda-section eda-mcp" aria-labelledby={headingId}>
			<SectionHeader
				headingId={headingId}
				title="MCP servers"
				description={
					<p>
						Remote MCP servers the assistant can use, over Streamable HTTP or SSE. Keys are
						write-only and stored encrypted.
					</p>
				}
			/>
			<div className="eda-actions">
				<button
					ref={addRef}
					type="button"
					className="eda-button eda-button--primary"
					disabled={editing?.kind === "new"}
					onClick={() => setEditing({ kind: "new", session: Date.now() })}
				>
					Add server
				</button>
			</div>
			<StatusLine message={status.message} tone={status.tone} />

			{editing !== null && (editing.kind === "new" || editingServer !== null) && (
				<Editor
					key={editing.session}
					call={call}
					saved={editingServer}
					onSaved={(server) => {
						replace(server);
						setEditing((current) => ({
							kind: "edit",
							id: server.id,
							session: current?.session ?? 0,
						}));
					}}
					onSecret={(id, secret) =>
						setServers((current) =>
							(current ?? []).map((item) => (item.id === id ? { ...item, secret } : item)),
						)
					}
					onClose={close}
				/>
			)}

			{loadError !== null ? (
				<div className="eda-notice" role="alert">
					<p>{loadError}</p>
					<div className="eda-actions">
						<button type="button" className="eda-button" onClick={() => void retry()}>
							Try again
						</button>
					</div>
				</div>
			) : servers === null ? (
				<p className="eda-loading" role="status">
					Loading MCP servers…
				</p>
			) : servers.length === 0 ? (
				<p className="eda-hint">No MCP servers yet.</p>
			) : (
				<ul className="eda-list" aria-label="MCP servers">
					{servers.map((server) => (
						<ServerCard
							key={server.id}
							server={server}
							busy={busyId === server.id}
							editing={editing?.kind === "edit" && editing.id === server.id}
							onEdit={() => setEditing({ kind: "edit", id: server.id, session: Date.now() })}
							onToggle={() => void toggle(server)}
							onDelete={() => remove(server)}
						/>
					))}
				</ul>
			)}
		</section>
	);
};

export default McpServersSection;
