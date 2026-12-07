import { describe, expect, test } from "bun:test";
import {
	fenceIsClosed,
	fenceLanguage,
	hasMath,
	isPlainLanguage,
	languageLabel,
	scanFences,
	stripCode,
} from "./detect.ts";

describe("scanFences", () => {
	test("finds a closed fence and its language", () => {
		expect(scanFences("intro\n```ts title=a.ts\nconst a = 1;\n```\nafter")).toEqual([
			{ language: "ts", closed: true, startLine: 1, endLine: 3 },
		]);
	});

	test("an unclosed fence runs to the end", () => {
		expect(scanFences("```ts\nconst a")).toEqual([
			{ language: "ts", closed: false, startLine: 0, endLine: 1 },
		]);
	});

	test("a shorter or different marker doesn't close a fence", () => {
		const fences = scanFences("````md\n```\n~~~~\nstill inside");
		expect(fences).toHaveLength(1);
		expect(fences[0]?.closed).toBe(false);
	});

	test("a longer closing run closes the fence", () => {
		expect(scanFences("~~~\nx\n~~~~~")[0]?.closed).toBe(true);
	});

	test("fences inside blockquotes and lists", () => {
		const fences = scanFences("> ```mermaid\n> graph TD\n> ```\n\n- item\n\n  ```js\n  x\n  ```");
		expect(fences.map((f) => [f.language, f.closed])).toEqual([
			["mermaid", true],
			["js", true],
		]);
	});

	test("a backtick fence with a backtick in its info string isn't a fence", () => {
		expect(scanFences("``` a`b\ntext")).toEqual([]);
	});
});

describe("fenceIsClosed", () => {
	test("open and closed fences", () => {
		expect(fenceIsClosed("```mermaid\ngraph TD\nA-->B")).toBe(false);
		expect(fenceIsClosed("```mermaid\ngraph TD\nA-->B\n```")).toBe(true);
		expect(fenceIsClosed("```mermaid")).toBe(false);
		expect(fenceIsClosed("```mermaid\n")).toBe(false);
	});

	test("container prefixes on the closing line", () => {
		expect(fenceIsClosed("```mermaid\n> graph TD\n> ```")).toBe(true);
		expect(fenceIsClosed("```mermaid\n  graph TD\n  ```  ")).toBe(true);
	});

	test("text after the closing run means it isn't a closing fence", () => {
		expect(fenceIsClosed("```js\nx\n``` not yet")).toBe(false);
	});

	test("indented code has nothing left to arrive", () => {
		expect(fenceIsClosed("    const a = 1;")).toBe(true);
	});
});

describe("fenceLanguage", () => {
	test("first word, lower-cased", () => {
		expect(fenceLanguage(" TypeScript  title=x ")).toBe("typescript");
		expect(fenceLanguage("")).toBe("");
	});
});

describe("stripCode", () => {
	test("blanks fences and inline code", () => {
		const stripped = stripCode("a `$x$` b\n```\n$y$\n```\nc ``$z$`` d");
		expect(stripped).not.toContain("$x$");
		expect(stripped).not.toContain("$y$");
		expect(stripped).not.toContain("$z$");
		expect(stripped).toContain("a");
		expect(stripped).toContain("d");
	});
});

describe("hasMath", () => {
	test("inline and display dollars", () => {
		expect(hasMath("Euler: $e^{i\\pi} + 1 = 0$.")).toBe(true);
		expect(hasMath("$x$")).toBe(true);
		expect(hasMath("$$\n\\int_0^1 x\\,dx\n$$")).toBe(true);
		expect(hasMath("Inline $$a+b$$ display")).toBe(true);
	});

	test("LaTeX bracket forms", () => {
		expect(hasMath("so \\(a^2\\) holds")).toBe(true);
		expect(hasMath("\\[\na^2 + b^2\n\\]")).toBe(true);
	});

	test("prices aren't math", () => {
		expect(hasMath("It costs $5 and $7.")).toBe(false);
		expect(hasMath("Between $10 and $20 per month")).toBe(false);
		expect(hasMath("Just $5")).toBe(false);
	});

	test("escaped dollars aren't math", () => {
		expect(hasMath("costs \\$5 or \\$7, \\$x\\$")).toBe(false);
	});

	test("math inside code isn't math", () => {
		expect(hasMath("Use `$x$` in a template.")).toBe(false);
		expect(hasMath("```sh\necho $HOME $PATH\nexport A=$B$C\n```")).toBe(false);
		expect(hasMath("```tex\n$x$")).toBe(false);
	});

	test("an unclosed delimiter isn't math yet", () => {
		expect(hasMath("Let $x")).toBe(false);
		expect(hasMath("$$\n\\int_0^1")).toBe(false);
		expect(hasMath("plain prose")).toBe(false);
	});
});

describe("languages", () => {
	test("plain languages skip highlighting", () => {
		expect(isPlainLanguage("")).toBe(true);
		expect(isPlainLanguage(undefined)).toBe(true);
		expect(isPlainLanguage("Text")).toBe(true);
		expect(isPlainLanguage("ts")).toBe(false);
	});

	test("labels", () => {
		expect(languageLabel("")).toBe("Text");
		expect(languageLabel("ts")).toBe("ts");
	});
});
