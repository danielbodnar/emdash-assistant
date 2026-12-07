/**
 * A fetch for tests: answers from a handler and records every request, so a
 * test can assert what was sent, or that nothing was.
 */

export interface RecordedRequest {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: string | null;
	redirect: RequestRedirect | undefined;
	credentials: RequestCredentials | undefined;
}

export type FetchHandler = (request: RecordedRequest) => Response | Promise<Response>;

export const recordingFetch = (handler: FetchHandler) => {
	const requests: RecordedRequest[] = [];
	const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		const recorded: RecordedRequest = {
			url,
			method: init?.method ?? "GET",
			headers: Object.fromEntries(new Headers(init?.headers).entries()),
			body: typeof init?.body === "string" ? init.body : null,
			redirect: init?.redirect,
			credentials: init?.credentials,
		};
		requests.push(recorded);
		return handler(recorded);
	}) as typeof fetch;
	return { fetch: fetchImpl, requests };
};

export const jsonResponse = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const htmlResponse = (html: string, status = 200): Response =>
	new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8" } });

/** Every string in a value, so a test can check a secret appears nowhere in it. */
export const serialized = (value: unknown): string =>
	JSON.stringify(value, (_key, inner: unknown) =>
		inner instanceof Error ? { message: inner.message } : inner,
	);
