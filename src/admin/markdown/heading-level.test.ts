import { describe, expect, test } from "bun:test";
import { replyHeadingTag } from "./heading-level.ts";

describe("replyHeadingTag", () => {
	test("moves reply headings below the page's own", () => {
		expect([1, 2, 3, 4, 5, 6].map(replyHeadingTag)).toEqual(["h3", "h4", "h5", "h6", "h6", "h6"]);
	});
});
