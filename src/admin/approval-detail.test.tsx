import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalDetailView } from "./approval-detail.tsx";
import { CODE_CHANGE_NOTICE, proposalDetail } from "./tool-view.ts";

describe("ApprovalDetailView", () => {
	test("a code change shows every path and the whole of every file, as text", () => {
		const detail = proposalDetail({
			title: "Fix footer",
			body: "Why",
			files: [
				{ path: "src/a.astro", content: "<script>alert(1)</script>\nline 2" },
				{ path: "src/b.css", content: "a { color: red; }" },
			],
		});
		if (!detail) throw new Error("expected a detail");
		const html = renderToStaticMarkup(<ApprovalDetailView detail={detail} />);
		expect(html).toContain("src/a.astro");
		expect(html).toContain("src/b.css");
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;\nline 2");
		expect(html).not.toContain("<script>");
		expect(html).toContain("a { color: red; }");
		expect(html).toContain("2 files change");
		expect(html).toContain(CODE_CHANGE_NOTICE.replace("\x27", "&#x27;"));
	});

	test("an entry shows its title, collection, id and revision", () => {
		const html = renderToStaticMarkup(
			<ApprovalDetailView
				detail={{ kind: "entry", collection: "posts", id: "01A", title: "Hello", rev: "rev-3" }}
			/>,
		);
		for (const text of ["Hello", "posts", "01A", "rev-3", "Revision"]) {
			expect(html).toContain(text);
		}
	});
});
