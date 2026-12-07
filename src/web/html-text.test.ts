import { describe, expect, test } from "bun:test";
import {
	collapseWhitespace,
	decodeEntities,
	htmlTitle,
	htmlToText,
	inlineText,
} from "./html-text.ts";

describe("htmlToText", () => {
	test("drops script, style, noscript, svg, template, head and comments", () => {
		const html = `<!doctype html><html><head><title>T</title><style>p{color:red}</style></head>
			<body><script>alert("x")</script><noscript>Enable JS</noscript>
			<svg><text>chart label</text></svg><template><p>hidden</p></template>
			<!-- a comment --><p>Visible</p></body></html>`;
		expect(htmlToText(html)).toBe("Visible");
	});

	test("drops an unclosed script to the end", () => {
		expect(htmlToText("<p>Before</p><script>var a = '<p>no</p>'")).toBe("Before");
	});

	test("keeps headings and list items as lines", () => {
		const html = `<h1>Title</h1><p>Intro text.</p><h2 class="x">Part</h2>
			<ul><li>One</li><li>Two <b>bold</b></li></ul><ol><li>First</li></ol>`;
		expect(htmlToText(html)).toBe(
			"# Title\n\nIntro text.\n\n## Part\n\n- One\n- Two bold\n\n- First",
		);
	});

	test("turns breaks and blocks into lines and cells into spaces", () => {
		const html = "<div>a<br>b</div><table><tr><td>x</td><td>y</td></tr></table>";
		expect(htmlToText(html)).toBe("a\nb\n\nx y");
	});

	test("decodes entities and collapses whitespace", () => {
		expect(htmlToText("<p>Fish&nbsp;&amp;   chips&#33; &#x2014; &copy;  2026</p>")).toBe(
			"Fish & chips! — © 2026",
		);
	});

	test("leaves decoded markup as text", () => {
		expect(htmlToText("<p>&lt;script&gt;x&lt;/script&gt;</p>")).toBe("<script>x</script>");
	});

	test("plain text passes through", () => {
		expect(htmlToText("Just text\n\n\n\nwith gaps")).toBe("Just text\n\nwith gaps");
	});
});

describe("decodeEntities", () => {
	test("replaces invalid code points and keeps unknown names", () => {
		expect(decodeEntities("&#0;&#xD800;&#x110000;&unknown;")).toBe("���&unknown;");
	});
});

describe("htmlTitle", () => {
	test("reads the title on one line", () => {
		expect(htmlTitle("<head><title>\n A &amp; B \n</title></head>")).toBe("A & B");
	});

	test("null without a title", () => {
		expect(htmlTitle("<p>none</p>")).toBeNull();
		expect(htmlTitle("<title>  </title>")).toBeNull();
	});
});

describe("inlineText", () => {
	test("strips tags onto one line", () => {
		expect(inlineText("The <strong>best</strong>\n fish &amp; chips")).toBe(
			"The best fish & chips",
		);
	});
});

describe("collapseWhitespace", () => {
	test("normalises line endings and trims", () => {
		expect(collapseWhitespace("  a \r\n\r\n\r\n b\t\tc  ")).toBe("a\n\nb c");
	});
});
