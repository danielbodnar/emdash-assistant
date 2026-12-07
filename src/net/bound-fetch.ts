/**
 * The global fetch, safe to store on an object and call as `deps.fetch(...)`.
 * Workers throw "Illegal invocation" when fetch runs with a `this` other
 * than the global, so the call goes through a wrapper.
 */
export const boundFetch: typeof fetch = Object.assign(
	(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => fetch(input, init),
	fetch,
);
