/**
 * The admin's colour mode, for the parts of a reply that pick a theme in
 * script (highlighted code and diagrams). The admin sets `data-mode="light"`
 * or `data-mode="dark"` on `<html>`; without it, the system preference wins.
 */
import { useSyncExternalStore } from "react";

export type AdminTheme = "light" | "dark";

const DARK_QUERY = "(prefers-color-scheme: dark)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const MODE_ATTRIBUTE = "data-mode";

/** The theme for a `data-mode` value, falling back to the system preference. */
export const resolveAdminTheme = (
	mode: string | null | undefined,
	prefersDark: boolean,
): AdminTheme => {
	if (mode === "dark" || mode === "light") return mode;
	return prefersDark ? "dark" : "light";
};

/** Shiki's bundled theme for each mode. */
export const shikiThemeFor = (theme: AdminTheme): "github-dark" | "github-light" =>
	theme === "dark" ? "github-dark" : "github-light";

/** Mermaid's built-in theme for each mode. */
export const mermaidThemeFor = (theme: AdminTheme): "dark" | "default" =>
	theme === "dark" ? "dark" : "default";

const media = (query: string): MediaQueryList | null =>
	typeof globalThis.matchMedia === "function" ? globalThis.matchMedia(query) : null;

const subscribeMedia =
	(query: string) =>
	(onChange: () => void): (() => void) => {
		const list = media(query);
		list?.addEventListener("change", onChange);
		return () => list?.removeEventListener("change", onChange);
	};

const readTheme = (): AdminTheme =>
	resolveAdminTheme(
		globalThis.document?.documentElement.getAttribute(MODE_ATTRIBUTE),
		media(DARK_QUERY)?.matches ?? false,
	);

const subscribeTheme = (onChange: () => void): (() => void) => {
	const root = globalThis.document?.documentElement;
	const observer =
		root && typeof MutationObserver === "function" ? new MutationObserver(onChange) : null;
	observer?.observe(root as HTMLElement, { attributes: true, attributeFilter: [MODE_ATTRIBUTE] });
	const unsubscribeMedia = subscribeMedia(DARK_QUERY)(onChange);
	return () => {
		observer?.disconnect();
		unsubscribeMedia();
	};
};

/** The admin's current theme, updated when it or the system preference changes. */
export const useAdminTheme = (): AdminTheme =>
	useSyncExternalStore(subscribeTheme, readTheme, () => "light");

const subscribeReducedMotion = subscribeMedia(REDUCED_MOTION_QUERY);
const readReducedMotion = (): boolean => media(REDUCED_MOTION_QUERY)?.matches ?? false;

/** Whether the person has asked for reduced motion. */
export const usePrefersReducedMotion = (): boolean =>
	useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
