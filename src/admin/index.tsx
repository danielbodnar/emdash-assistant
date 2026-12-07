/**
 * Admin entry for the native plugin. EmDash's admin looks a page up by path in
 * `pages` and renders it as a component with no props (`<Page />`), so the
 * values are components even though PluginAdminExports types them as elements.
 *
 * Both pages load lazily: the chat page pulls in assistant-ui and the AI SDK.
 * PageBoundary catches a chunk that fails to load.
 */
import { Suspense, lazy } from "react";
import type { ComponentType } from "react";
import { PageBoundary } from "./page-boundary.tsx";

const ChatPage = lazy(() => import("./chat-page.tsx"));
const SettingsPage = lazy(() => import("./settings-page.tsx"));

const Loading = () => (
	<p className="eda-loading" role="status">
		Loading…
	</p>
);

const page = (Page: ComponentType) => () => (
	<PageBoundary>
		<Suspense fallback={<Loading />}>
			<Page />
		</Suspense>
	</PageBoundary>
);

export const AssistantPage = page(ChatPage);
export const AssistantSettingsPage = page(SettingsPage);

export const pages: Record<string, ComponentType> = {
	"/": AssistantPage,
	"/settings": AssistantSettingsPage,
};
