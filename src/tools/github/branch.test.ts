import { describe, expect, test } from "bun:test";
import { isValidBranchName } from "../../github/paths.ts";
import { contentHash, fnv1a32, proposalBranchName, slugify } from "./branch.ts";

describe("slugify", () => {
	test("lowercases, folds accents and dashes the rest", () => {
		expect(slugify("Restyle the Footer: grid layout!")).toBe("restyle-the-footer-grid-layout");
		expect(slugify("Café menu")).toBe("cafe-menu");
	});

	test("caps the length without a trailing dash", () => {
		const slug = slugify("a ".repeat(30) + "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
		expect(slug.length).toBeLessThanOrEqual(40);
		expect(slug.endsWith("-")).toBe(false);
	});

	test("falls back when nothing is left", () => {
		expect(slugify("!!!")).toBe("change");
		expect(slugify("")).toBe("change");
	});
});

describe("fnv1a32", () => {
	test("matches the reference vectors", () => {
		expect(fnv1a32("")).toBe("811c9dc5");
		expect(fnv1a32("a")).toBe("e40c292c");
		expect(fnv1a32("foobar")).toBe("bf9cf968");
	});
});

describe("proposalBranchName", () => {
	const files = [
		{ path: "src/components/Footer.astro", content: "<footer></footer>\n" },
		{ path: "src/styles/footer.css", content: "footer { display: grid; }\n" },
	];

	test("is assistant/<slug>-<7 hex>", () => {
		const name = proposalBranchName("Use a grid footer", files);
		expect(name).toMatch(/^assistant\/use-a-grid-footer-[0-9a-f]{7}$/);
		expect(isValidBranchName(name)).toBe(true);
	});

	test("is the same for the same files in any order", () => {
		expect(proposalBranchName("x", files)).toBe(proposalBranchName("x", files.toReversed()));
	});

	test("changes when any content or path changes", () => {
		const base = contentHash(files);
		expect(contentHash([{ ...files[0]!, content: "<footer> </footer>\n" }, files[1]!])).not.toBe(
			base,
		);
		expect(contentHash([{ ...files[0]!, path: "src/Footer.astro" }, files[1]!])).not.toBe(base);
	});

	test("never names the default branch", () => {
		expect(proposalBranchName("main", files).startsWith("assistant/")).toBe(true);
	});
});
