/**
 * Form parts shared by every settings section: labelled fields with tied
 * hints and errors, a write-only secret field, and a live status line.
 *
 * Every control has a visible label tied with `htmlFor`. A hint and an error
 * are tied with `aria-describedby`; an error also sets `aria-invalid`. The
 * error text sits in a polite live region that's always rendered, so a new
 * error is announced when it appears.
 */
import { useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import type { SecretStatus } from "../../types.ts";
import { describeSecretStatus, describedBy, formatSavedAt, hasError } from "./view.ts";

interface FieldBase {
	label: string;
	/** Help text under the control. */
	hint?: string;
	/** Error text; marks the control invalid and is announced. */
	error?: string | null;
	disabled?: boolean;
}

const ariaFor = (id: string, hint: string | undefined, error: string | null | undefined) => ({
	"aria-invalid": hasError(error) ? true : undefined,
	"aria-describedby": describedBy(id, hint !== undefined && hint !== "", hasError(error)),
});

const Hint = ({ id, hint }: { id: string; hint: string | undefined }) =>
	hint === undefined || hint === "" ? null : (
		<p className="eda-hint" id={`${id}-hint`}>
			{hint}
		</p>
	);

const ErrorText = ({ id, error }: { id: string; error: string | null | undefined }) => (
	<p className="eda-field__error" id={`${id}-error`} aria-live="polite">
		{hasError(error) ? error : ""}
	</p>
);

const Field = ({
	id,
	label,
	hint,
	error,
	children,
}: {
	id: string;
	label: string;
	hint: string | undefined;
	error: string | null | undefined;
	children: ReactNode;
}) => (
	<div className="eda-field" data-invalid={hasError(error) ? "" : undefined}>
		<label className="eda-label" htmlFor={id}>
			{label}
		</label>
		{children}
		<Hint id={id} hint={hint} />
		<ErrorText id={id} error={error} />
	</div>
);

export interface TextFieldProps extends FieldBase {
	value: string;
	onChange(value: string): void;
	type?: "text" | "url";
	placeholder?: string;
	required?: boolean;
}

export const TextField = ({
	label,
	hint,
	error,
	disabled,
	value,
	onChange,
	type = "text",
	placeholder,
	required,
}: TextFieldProps) => {
	const id = useId();
	return (
		<Field id={id} label={label} hint={hint} error={error}>
			<input
				id={id}
				className="eda-input"
				type={type}
				inputMode={type === "url" ? "url" : undefined}
				autoComplete="off"
				spellCheck={type === "url" ? false : undefined}
				value={value}
				placeholder={placeholder}
				required={required}
				disabled={disabled}
				onChange={(event) => onChange(event.currentTarget.value)}
				{...ariaFor(id, hint, error)}
			/>
		</Field>
	);
};

export interface TextAreaFieldProps extends FieldBase {
	value: string;
	onChange(value: string): void;
	rows?: number;
	/** Monospace, for SKILL.md and JSON. */
	code?: boolean;
}

export const TextAreaField = ({
	label,
	hint,
	error,
	disabled,
	value,
	onChange,
	rows = 6,
	code = false,
}: TextAreaFieldProps) => {
	const id = useId();
	return (
		<Field id={id} label={label} hint={hint} error={error}>
			<textarea
				id={id}
				className={code ? "eda-input eda-textarea eda-textarea--code" : "eda-input eda-textarea"}
				rows={rows}
				spellCheck={code ? false : undefined}
				value={value}
				disabled={disabled}
				onChange={(event) => onChange(event.currentTarget.value)}
				{...ariaFor(id, hint, error)}
			/>
		</Field>
	);
};

export interface SelectFieldProps<T extends string> extends FieldBase {
	value: T;
	options: readonly { value: T; label: string }[];
	onChange(value: T): void;
}

export const SelectField = <T extends string>({
	label,
	hint,
	error,
	disabled,
	value,
	options,
	onChange,
}: SelectFieldProps<T>) => {
	const id = useId();
	return (
		<Field id={id} label={label} hint={hint} error={error}>
			<select
				id={id}
				className="eda-input"
				value={value}
				disabled={disabled}
				onChange={(event) => {
					const next = options.find((option) => option.value === event.currentTarget.value);
					if (next !== undefined) onChange(next.value);
				}}
				{...ariaFor(id, hint, error)}
			>
				{options.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</select>
		</Field>
	);
};

export interface ToggleFieldProps extends FieldBase {
	checked: boolean;
	onChange(checked: boolean): void;
}

export const ToggleField = ({
	label,
	hint,
	error,
	disabled,
	checked,
	onChange,
}: ToggleFieldProps) => {
	const id = useId();
	return (
		<div className="eda-field" data-invalid={hasError(error) ? "" : undefined}>
			<div className="eda-choice">
				<input
					id={id}
					type="checkbox"
					className="eda-check"
					checked={checked}
					disabled={disabled}
					onChange={(event) => onChange(event.currentTarget.checked)}
					{...ariaFor(id, hint, error)}
				/>
				<label htmlFor={id}>{label}</label>
			</div>
			<Hint id={id} hint={hint} />
			<ErrorText id={id} error={error} />
		</div>
	);
};

export interface SecretFieldProps extends FieldBase {
	status: SecretStatus;
	/**
	 * Saves the typed value (empty clears it). The field empties itself after
	 * a successful save; the value is never kept in state longer than that.
	 */
	onSave(value: string): Promise<{ ok: true } | { ok: false; message: string }>;
}

type Outcome = { message: string; tone: NonNullable<StatusLineProps["tone"]> } | null;

/**
 * A write-only secret. The input is uncontrolled: the typed value lives only
 * in the DOM, is read once when saving, and is cleared after a successful
 * save. Enter saves without submitting a surrounding form.
 */
export const SecretField = ({ label, hint, error, disabled, status, onSave }: SecretFieldProps) => {
	const id = useId();
	const input = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [outcome, setOutcome] = useState<Outcome>(null);
	const shownError = problem ?? error;
	const hintText = hint ?? "Write-only. The value is never shown after saving.";
	const view = describeSecretStatus(status);

	const save = async (value: string) => {
		setBusy(true);
		setProblem(null);
		setOutcome({ message: value === "" ? "Clearing…" : "Saving…", tone: "info" });
		const result = await onSave(value).catch(() => ({
			ok: false as const,
			message: "The key couldn't be saved. Try again.",
		}));
		setBusy(false);
		if (result.ok) {
			if (input.current !== null) input.current.value = "";
			setOutcome({ message: value === "" ? "Key cleared." : "Key saved.", tone: "success" });
			return;
		}
		setProblem(result.message);
		setOutcome({ message: result.message, tone: "error" });
		input.current?.focus();
	};

	const saveTyped = () => {
		const value = input.current?.value.trim() ?? "";
		if (value === "") {
			setProblem(status.set ? "Type a new value, or use Clear." : "Type a value to save.");
			input.current?.focus();
			return;
		}
		void save(value);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key !== "Enter") return;
		event.preventDefault();
		if (!busy) saveTyped();
	};

	return (
		<div className="eda-field eda-secret" data-invalid={hasError(shownError) ? "" : undefined}>
			<label className="eda-label" htmlFor={id}>
				{label}
			</label>
			<p className="eda-key-status" data-set={status.set ? "" : undefined} id={`${id}-status`}>
				<strong>{view.label}</strong>
				{view.store !== null && <span> · {view.store}</span>}
				{view.savedAt !== null && (
					<span>
						{" "}
						· Saved <time dateTime={view.savedAt}>{formatSavedAt(view.savedAt)}</time>
					</span>
				)}
			</p>
			<div className="eda-secret__row">
				<input
					ref={input}
					id={id}
					className="eda-input"
					type="password"
					// Browsers ignore "off" on password inputs; "new-password" stops autofill.
					autoComplete="new-password"
					data-1p-ignore=""
					data-lpignore="true"
					spellCheck={false}
					defaultValue=""
					disabled={disabled}
					onKeyDown={onKeyDown}
					onInput={() => setProblem(null)}
					aria-invalid={hasError(shownError) ? true : undefined}
					aria-describedby={[`${id}-status`, describedBy(id, true, hasError(shownError))]
						.filter(Boolean)
						.join(" ")}
				/>
				<div className="eda-secret__actions">
					<button
						type="button"
						className="eda-button"
						disabled={disabled === true || busy}
						onClick={saveTyped}
					>
						{status.set ? "Replace" : "Save"}
					</button>
					{status.set && (
						<button
							type="button"
							className="eda-button"
							disabled={disabled === true || busy}
							onClick={() => void save("")}
						>
							Clear
						</button>
					)}
				</div>
			</div>
			<Hint id={id} hint={hintText} />
			<ErrorText id={id} error={shownError} />
			<StatusLine
				message={outcome?.tone === "error" ? null : (outcome?.message ?? null)}
				tone={outcome?.tone ?? "info"}
			/>
		</div>
	);
};

export interface StatusLineProps {
	/** Null renders an empty live region, so later messages are announced. */
	message: string | null;
	tone?: "info" | "success" | "error";
}

export const StatusLine = ({ message, tone = "info" }: StatusLineProps) => (
	<p className="eda-status" role="status" data-tone={tone}>
		{message ?? ""}
	</p>
);

export interface SectionHeaderProps {
	headingId: string;
	title: string;
	description?: ReactNode;
}

export const SectionHeader = ({ headingId, title, description }: SectionHeaderProps) => (
	<header className="eda-section__head">
		<h2 id={headingId} className="eda-section__title">
			{title}
		</h2>
		{description !== undefined && <div className="eda-section__description">{description}</div>}
	</header>
);
