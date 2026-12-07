import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { markdownElements } from "./elements.tsx";
import { disallowedElements, pipelineOptions } from "./pipeline.ts";

const render = (text: string): string =>
	renderToStaticMarkup(
		<ReactMarkdown
			remarkPlugins={[...pipelineOptions.remarkPlugins]}
			urlTransform={pipelineOptions.urlTransform}
			disallowedElements={[...disallowedElements]}
			components={markdownElements}
		>
			{text}
		</ReactMarkdown>,
	);

const elements = (html: string, tag: string): number =>
	(html.match(new RegExp(`<${tag}[\\s>/]`, "gi")) ?? []).length;

describe("raw HTML", () => {
	test("an img with onerror shows as text", () => {
		const html = render('Look: <img src=x onerror="alert(1)">');
		expect(elements(html, "img")).toBe(0);
		expect(html).toContain("&lt;img");
		expect(html).not.toMatch(/<[^>]+onerror/i);
	});

	test("script, iframe, style and form never become elements", () => {
		const html = render(
			"<script>alert(1)</script>\n\n<iframe src=https://example.org></iframe>\n\n<style>p{}</style>\n\n<form action=/x><input></form>",
		);
		for (const tag of ["script", "iframe", "style", "form", "input"]) {
			expect(elements(html, tag)).toBe(0);
		}
		expect(html).toContain("&lt;script&gt;");
	});

	test("inline HTML inside a paragraph stays text", () => {
		const html = render('Hello <b onclick="x()">there</b>');
		expect(elements(html, "b")).toBe(0);
		expect(html).toContain("&lt;b");
	});
});

describe("links", () => {
	test("a javascript link renders without a link", () => {
		const html = render("[click](javascript:alert(1))");
		expect(elements(html, "a")).toBe(0);
		expect(html).toContain("click");
		expect(html).not.toContain("javascript:");
	});

	test("a data link renders without a link", () => {
		const html = render("[doc](data:text/html;base64,PHNjcmlwdD4=)");
		expect(elements(html, "a")).toBe(0);
	});

	test("a protocol-relative link renders without a link", () => {
		expect(elements(render("[x](//evil.example/a)"), "a")).toBe(0);
	});

	test("an external link opens in a new tab without opener or referrer", () => {
		const html = render("[page](https://example.org/page)");
		expect(html).toContain('href="https://example.org/page"');
		expect(html).toContain('target="_blank"');
		expect(html).toContain('rel="noopener noreferrer"');
	});

	test("a relative link stays in the tab", () => {
		const html = render("[posts](/_emdash/admin/content/posts)");
		expect(html).toContain('href="/_emdash/admin/content/posts"');
		expect(html).not.toContain("target=");
	});

	test("mailto links and autolinks", () => {
		expect(render("<mailto:editor@example.org>")).toContain('href="mailto:editor@example.org"');
		expect(render("See https://example.org/x for more")).toContain('href="https://example.org/x"');
	});
});

describe("images", () => {
	test("an http image shows its alt text and makes no request", () => {
		const html = render("![chart](http://example.org/chart.png)");
		expect(elements(html, "img")).toBe(0);
		expect(html).toContain("chart");
		expect(html).not.toContain("example.org/chart.png");
	});

	test("a data image shows its alt text", () => {
		expect(elements(render("![pixel](data:image/png;base64,AAAA)"), "img")).toBe(0);
	});

	test("an https image waits for a click and makes no request", () => {
		const html = render("![chart](https://collector.example/p.png?d=draft-secret)");
		expect(elements(html, "img")).toBe(0);
		expect(html).not.toContain("draft-secret");
		expect(html).toContain('<button type="button" class="eda-md__img-load">');
		expect(html).toContain("Load image from collector.example: chart");
	});
});

describe("GitHub-flavoured markdown", () => {
	test("a table sits in a focusable, labelled scroll box", () => {
		const html = render("| a | b |\n| - | - |\n| 1 | 2 |");
		expect(html).toMatch(
			/<div class="eda-md__table" role="region" aria-label="Table" tabindex="0"><table>/,
		);
		expect(html).toContain("<th>a</th>");
		expect(html).toContain("<td>1</td>");
	});

	test("task list checkboxes are disabled and read-only", () => {
		const html = render("- [x] done\n- [ ] todo");
		expect(elements(html, "input")).toBe(2);
		const inputs = html.match(/<input[^>]*>/g) ?? [];
		expect(inputs.every((input) => input.includes("disabled"))).toBe(true);
		expect(inputs.every((input) => input.includes("readOnly") || input.includes("readonly"))).toBe(
			true,
		);
		expect(inputs.filter((input) => input.includes("checked")).length).toBe(1);
	});

	test("strikethrough, headings, blockquotes and rules", () => {
		const html = render("# Title\n\n~~gone~~\n\n> quoted\n\n---");
		expect(html).toContain('<h3 data-level="1">Title</h3>');
		expect(html).toContain("<del>gone</del>");
		expect(html).toContain("<blockquote>");
		expect(html).toContain("<hr/>");
	});
});

describe("code fences", () => {
	test("an unclosed fence renders as a code block, marked open", () => {
		const html = render("```ts\nconst a");
		expect(html).toMatch(
			/<pre><code class="language-ts" data-fence="open">const a\n?<\/code><\/pre>/,
		);
	});

	test("a closed fence is marked closed", () => {
		const html = render("```mermaid\ngraph TD\nA-->B\n```\n\nafter");
		expect(html).toContain('data-fence="closed"');
		expect(html).toContain("<p>after</p>");
	});

	test("a fence in a blockquote is marked by its own closing line", () => {
		expect(render("> ```mermaid\n> graph TD\n> ```")).toContain('data-fence="closed"');
		expect(render("> ```mermaid\n> graph TD")).toContain('data-fence="open"');
	});

	test("inline code isn't a code block", () => {
		const html = render("Use `bun test` here");
		expect(html).toContain("<code>bun test</code>");
		expect(html).not.toContain("data-fence");
	});
});

describe("headings", () => {
	test("sit below the page's own headings and keep their written level", () => {
		const html = render("# Title\n\n## Part\n\n#### Deep");
		expect(html).toContain('<h3 data-level="1">Title</h3>');
		expect(html).toContain('<h4 data-level="2">Part</h4>');
		expect(html).toContain('<h6 data-level="4">Deep</h6>');
		expect(elements(html, "h1")).toBe(0);
		expect(elements(html, "h2")).toBe(0);
	});
});

describe("display math", () => {
	test("a wide formula is a focusable, named region", async () => {
		const [remarkMath, rehypeKatex, { rehypeMathRegions }] = await Promise.all([
			import("remark-math"),
			import("rehype-katex"),
			import("./math-region.ts"),
		]);
		const html = renderToStaticMarkup(
			<ReactMarkdown
				remarkPlugins={[...pipelineOptions.remarkPlugins, remarkMath.default]}
				rehypePlugins={[[rehypeKatex.default, { throwOnError: false }], rehypeMathRegions]}
				urlTransform={pipelineOptions.urlTransform}
				disallowedElements={[...disallowedElements]}
				components={markdownElements}
			>
				{"$$\nx^2 + y^2 = z^2\n$$"}
			</ReactMarkdown>,
		);
		expect(html).toMatch(
			/<span class="katex-display" tabindex="0" role="region" aria-label="Math">/,
		);
	});
});
