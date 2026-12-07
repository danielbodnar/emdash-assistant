/**
 * Pure: validate a route's input with zod and turn the first problem into a
 * PortError "invalid" whose message names the field.
 */
import type { z } from "zod";
import { portError } from "../types.ts";

/** Pure: "field: problem" for the first issue, or the problem alone at the top level. */
export const issueMessage = (error: z.ZodError): string => {
	const issue = error.issues[0];
	if (issue === undefined) return "The request isn't valid.";
	const field = issue.path.map(String).join(".");
	return field === "" ? issue.message : `${field}: ${issue.message}`;
};

/** Throws PortError "invalid" when the input doesn't match. */
export const parseInput = <T>(schema: z.ZodType<T>, input: unknown): T => {
	const parsed = schema.safeParse(input ?? {});
	if (!parsed.success) throw portError("invalid", issueMessage(parsed.error));
	return parsed.data;
};
