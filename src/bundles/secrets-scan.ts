/**
 * Pure: finds places in a parsed manifest that look like they hold a secret.
 *
 * A key is suspect when its whole name is a credential word (`token`,
 * `headers`, `apiKey`, ...). A string is suspect when it parses as a URL with
 * a username or password. Only paths are reported, never values, so the
 * result is safe to show. The walk is iterative, so deeply nested JSON can't
 * exhaust the stack.
 */

export const SECRET_KEY_PATTERN =
	/^(headers?|authorization|auth|token|access[_-]?token|api[_-]?key|apikey|secret|client[_-]?secret|password|passwd|bearer|cookie|credentials?)$/i;

/** Most paths reported; the rest are counted. */
export const MAX_SECRET_PATHS = 10;

const SAFE_KEY = /^[A-Za-z0-9_-]{1,64}$/;

/** Pure: a path segment for a key, with odd keys replaced so a path never echoes free text. */
const keySegment = (parent: string, key: string): string => {
	const name = SAFE_KEY.test(key) ? key : "?";
	return parent === "" ? name : `${parent}.${name}`;
};

/** Pure: whether a string is a URL carrying a username or password. */
export const hasUserinfo = (value: string): boolean => {
	if (!value.includes("@") || !value.includes(":")) return false;
	try {
		const url = new URL(value.trim());
		return url.username !== "" || url.password !== "";
	} catch {
		return false;
	}
};

/** Pure: paths such as `mcpServers[0].headers`, in walk order. "(root)" for a bare string. */
export const findSecretKeys = (value: unknown): string[] => {
	const found: string[] = [];
	const stack: { path: string; value: unknown }[] = [{ path: "", value }];
	while (stack.length > 0) {
		const item = stack.pop();
		if (item === undefined) break;
		const current = item.value;
		if (typeof current === "string") {
			if (hasUserinfo(current)) found.push(item.path === "" ? "(root)" : item.path);
			continue;
		}
		if (Array.isArray(current)) {
			for (let index = current.length - 1; index >= 0; index--) {
				stack.push({ path: `${item.path}[${index}]`, value: current[index] });
			}
			continue;
		}
		if (current !== null && typeof current === "object") {
			const children: { path: string; value: unknown }[] = [];
			for (const [key, child] of Object.entries(current as Record<string, unknown>)) {
				const path = keySegment(item.path, key);
				if (SECRET_KEY_PATTERN.test(key)) found.push(path);
				else children.push({ path, value: child });
			}
			for (let index = children.length - 1; index >= 0; index--) {
				const child = children[index];
				if (child !== undefined) stack.push(child);
			}
		}
	}
	return found;
};

/** Pure: a short list of paths for a message, e.g. "a.token, b[0].headers and 3 more". */
export const describePaths = (paths: readonly string[]): string => {
	const shown = paths.slice(0, MAX_SECRET_PATHS);
	const rest = paths.length - shown.length;
	return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
};
