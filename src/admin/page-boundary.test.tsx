import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PageBoundary } from "./page-boundary.tsx";

describe("PageBoundary", () => {
	test("renders its children until something throws", () => {
		expect(
			renderToStaticMarkup(
				<PageBoundary>
					<p>page</p>
				</PageBoundary>,
			),
		).toBe("<p>page</p>");
	});

	test("an error switches it to a reload notice", () => {
		expect(PageBoundary.getDerivedStateFromError()).toEqual({ failed: true });
		const boundary = new PageBoundary({ children: <p>page</p> });
		boundary.state = PageBoundary.getDerivedStateFromError();
		const html = renderToStaticMarkup(<>{boundary.render()}</>);
		expect(html).toContain('role="alert"');
		expect(html).toContain("Reload");
		expect(html).not.toContain("<p>page</p>");
	});
});
