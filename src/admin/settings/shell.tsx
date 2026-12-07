/**
 * The Assistant settings page: a navigation list of sections and one section
 * shown at a time, chosen by the URL hash.
 *
 * - The hash is read on load and on every hashchange and popstate, so a link
 *   or a reload opens the same section and Back returns to the previous one.
 * - A nav click pushes a history entry with the new hash. Modified clicks keep
 *   the browser's behaviour (new tab, new window).
 * - Access is checked with the provider settings GET first. A 403 shows the
 *   permission message and no section is rendered, so no other settings
 *   request is made.
 * - Feature sections are lazy: each is the default export of
 *   `src/admin/<feature>/section.tsx`, rendered inside a region labelled by
 *   the heading id it's given.
 */
import { Component, Suspense, lazy, useEffect, useId, useRef, useState } from "react";
import type { ComponentType, LazyExoticComponent, MouseEvent, ReactNode } from "react";
import { createAdminApi } from "../api.ts";
import type { SettingsView } from "../../types.ts";
import GeneralSection from "./general-section.tsx";
import {
	SETTINGS_SECTIONS,
	hashFor,
	sectionLabel,
	sectionFromHash,
	type SettingsSectionId,
	type SettingsSectionProps,
} from "./sections.ts";
import { isPlainClick } from "./view.ts";
// oxlint-disable-next-line import/no-unassigned-import -- a stylesheet, bundled by Vite
import "./settings.css";

type FeatureSectionId = Exclude<SettingsSectionId, "general">;

const FEATURE_SECTIONS: Readonly<
	Record<FeatureSectionId, LazyExoticComponent<ComponentType<SettingsSectionProps>>>
> = {
	"mcp-servers": lazy(() => import("../mcp/section.tsx")),
	skills: lazy(() => import("../skills/section.tsx")),
	presets: lazy(() => import("../presets/section.tsx")),
	bundles: lazy(() => import("../bundles/section.tsx")),
	"plugin-tools": lazy(() => import("../plugin-tools/section.tsx")),
	"web-search": lazy(() => import("../web-search/section.tsx")),
};

const api = createAdminApi();

type Access =
	| { kind: "loading" }
	| { kind: "denied" }
	| { kind: "failed"; message: string }
	/** `seed` is the loaded view, handed to General once; it reloads after that. */
	| { kind: "ready"; seed: SettingsView | undefined };

const Loading = ({ text }: { text: string }) => (
	<p className="eda-loading" role="status">
		{text}
	</p>
);

/**
 * Keeps one failing section (a chunk that won't load, a render error) from
 * taking the page down. React only offers this as a class component. The
 * shell keys it by section, so moving to another section starts afresh.
 */
class SectionBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
	override state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	override render() {
		return this.state.failed ? (
			<div className="eda-notice" role="alert">
				<h2 className="eda-notice__title">This section couldn't be shown</h2>
				<p>Reload the page and try again.</p>
			</div>
		) : (
			this.props.children
		);
	}
}

const currentHash = (): string => (typeof window === "undefined" ? "" : window.location.hash);

const Page = ({ children }: { children: ReactNode }) => (
	<div className="eda-page eda-page--settings">
		<header className="eda-page__head">
			<h1 className="eda-page__title">Assistant settings</h1>
		</header>
		{children}
	</div>
);

/** Reads the provider settings, which also tells whether the caller may manage them. */
const loadAccess = async (): Promise<Access> => {
	const result = await api.getSettings();
	if (result.ok) return { kind: "ready", seed: result.value };
	return result.status === 403 ? { kind: "denied" } : { kind: "failed", message: result.message };
};

/** General gets the first view only, so a later visit shows what was saved since. */
const dropSeed = (current: Access): Access =>
	current.kind === "ready" && current.seed !== undefined
		? { kind: "ready", seed: undefined }
		: current;

const SettingsShell = () => {
	const [access, setAccess] = useState<Access>({ kind: "loading" });
	const [active, setActive] = useState<SettingsSectionId>(() => sectionFromHash(currentHash()));
	const panel = useRef<HTMLDivElement>(null);
	// Focus moves to a section when the admin changes to it, not on load.
	const focusedFor = useRef(active);
	// The shown section, for the window listeners, which outlive any one render.
	const shown = useRef(active);
	const base = useId();
	const headingId = `${base}-${active}-heading`;

	const show = (next: SettingsSectionId) => {
		if (next === shown.current) return;
		shown.current = next;
		setActive(next);
		if (next !== "general") setAccess(dropSeed);
	};

	useEffect(() => {
		let live = true;
		void loadAccess().then((next) => {
			if (live) setAccess(next);
		});
		return () => {
			live = false;
		};
	}, []);

	useEffect(() => {
		const sync = () => {
			const next = sectionFromHash(currentHash());
			if (next === shown.current) return;
			shown.current = next;
			setActive(next);
			if (next !== "general") setAccess(dropSeed);
		};
		window.addEventListener("hashchange", sync);
		window.addEventListener("popstate", sync);
		return () => {
			window.removeEventListener("hashchange", sync);
			window.removeEventListener("popstate", sync);
		};
	}, [shown]);

	useEffect(() => {
		if (focusedFor.current === active) return;
		focusedFor.current = active;
		panel.current?.focus();
	}, [active]);

	const retry = () => {
		setAccess({ kind: "loading" });
		void loadAccess().then(setAccess);
	};

	const go = (event: MouseEvent<HTMLAnchorElement>, id: SettingsSectionId) => {
		if (!isPlainClick(event)) return;
		event.preventDefault();
		if (id === active) {
			panel.current?.focus();
			return;
		}
		window.history.pushState(null, "", hashFor(id));
		show(id);
	};

	if (access.kind === "loading") {
		return (
			<Page>
				<Loading text="Loading settings…" />
			</Page>
		);
	}

	if (access.kind === "denied") {
		return (
			<Page>
				<div className="eda-notice" role="alert">
					<h2 className="eda-notice__title">
						You don't have permission to change assistant settings.
					</h2>
					<p>Ask an administrator if something here needs changing.</p>
				</div>
			</Page>
		);
	}

	if (access.kind === "failed") {
		return (
			<Page>
				<div className="eda-notice" role="alert">
					<h2 className="eda-notice__title">Couldn't load the settings</h2>
					<p>{access.message}</p>
					<div className="eda-actions">
						<button type="button" className="eda-button" onClick={retry}>
							Try again
						</button>
					</div>
				</div>
			</Page>
		);
	}

	const Feature = active === "general" ? null : FEATURE_SECTIONS[active];

	return (
		<Page>
			<div className="eda-settings">
				<nav className="eda-settings__nav" aria-label="Settings sections">
					<ul className="eda-settings__links">
						{SETTINGS_SECTIONS.map((section) => (
							<li key={section.id}>
								<a
									className="eda-settings__link"
									href={hashFor(section.id)}
									aria-current={section.id === active ? "page" : undefined}
									onClick={(event) => go(event, section.id)}
								>
									{section.label}
								</a>
							</li>
						))}
					</ul>
				</nav>
				<div
					ref={panel}
					className="eda-settings__panel"
					role="region"
					aria-label={`${sectionLabel(active)} settings`}
					tabIndex={-1}
				>
					<SectionBoundary key={active}>
						<Suspense fallback={<Loading text="Loading section…" />}>
							{Feature === null ? (
								<GeneralSection
									headingId={headingId}
									{...(access.seed === undefined ? {} : { initial: access.seed })}
								/>
							) : (
								<Feature headingId={headingId} />
							)}
						</Suspense>
					</SectionBoundary>
				</div>
			</div>
		</Page>
	);
};

export default SettingsShell;
