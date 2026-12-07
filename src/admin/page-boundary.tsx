/**
 * Error boundary for the plugin's pages. A lazy chunk that fails to load (a
 * deploy replaced it, or the network dropped) or a render error shows a
 * notice with a reload button instead of an empty page.
 *
 * A class because React has no hook for catching render errors.
 */
import { Component } from "react";
import type { ReactNode } from "react";

export interface PageBoundaryState {
	failed: boolean;
}

export const PageFailed = () => (
	<div className="eda-notice" role="alert">
		<p>The assistant page couldn't load. Reload to try again.</p>
		<p>
			<button type="button" className="eda-button" onClick={() => window.location.reload()}>
				Reload
			</button>
		</p>
	</div>
);

export class PageBoundary extends Component<{ children?: ReactNode }, PageBoundaryState> {
	override state: PageBoundaryState = { failed: false };

	static getDerivedStateFromError(): PageBoundaryState {
		return { failed: true };
	}

	override render(): ReactNode {
		return this.state.failed ? <PageFailed /> : this.props.children;
	}
}
