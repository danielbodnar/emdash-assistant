/**
 * Which URLs the server may fetch on someone's behalf: MCP servers, bundle
 * manifests, skill imports, web pages.
 *
 * Pure. A URL passes when it parses, uses an allowed scheme, carries no
 * username or password, uses the scheme's default port, and names a public
 * DNS host: no IP literal (the WHATWG parser already turns `0x7f.1` and
 * `2130706433` into `127.0.0.1`), no single-label name, and nothing under
 * `localhost`, `local`, `internal` or `home.arpa`.
 *
 * Workers can't resolve a name before fetching, so a public name that
 * resolves to a private address isn't caught here. Callers re-check every
 * redirect target with this function.
 */

export type UrlScheme = "http:" | "https:";

export type UrlRefusal =
	| "invalid"
	| "scheme"
	| "credentials"
	| "port"
	| "ip-address"
	| "local-host";

export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: UrlRefusal; message: string };

export interface UrlPolicy {
	/** Schemes allowed. Defaults to https only. */
	schemes?: readonly UrlScheme[];
}

const LOCAL_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"] as const;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

const refuse = (reason: UrlRefusal, message: string): UrlCheck => ({ ok: false, reason, message });

/** Pure: the hostname without a trailing dot, lowercased. */
const bareHost = (hostname: string): string => hostname.toLowerCase().replace(/\.$/, "");

/** Pure: whether a hostname names a host that isn't on the public internet. */
export const isLocalHostname = (hostname: string): boolean => {
	const host = bareHost(hostname);
	if (host === "localhost") return true;
	if (!host.includes(".")) return true;
	return LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix));
};

/** Pure: whether a (parsed) hostname is an IPv4 or IPv6 literal. */
export const isIpLiteral = (hostname: string): boolean =>
	hostname.startsWith("[") || IPV4.test(bareHost(hostname));

/** Pure: checks a URL against the policy. Messages are safe to show and never echo the URL. */
export const checkPublicUrl = (input: string | URL, policy: UrlPolicy = {}): UrlCheck => {
	const schemes = policy.schemes ?? ["https:"];
	let url: URL;
	try {
		url = new URL(typeof input === "string" ? input.trim() : input.href);
	} catch {
		return refuse("invalid", "That isn't a valid URL.");
	}
	if (!(schemes as readonly string[]).includes(url.protocol)) {
		const names = schemes.map((s) => s.slice(0, -1)).join(" or ");
		return refuse("scheme", `The URL must use ${names}.`);
	}
	if (url.username !== "" || url.password !== "") {
		return refuse("credentials", "The URL can't contain a username or password.");
	}
	if (url.port !== "") {
		return refuse("port", "The URL must use the default port.");
	}
	if (isIpLiteral(url.hostname)) {
		return refuse("ip-address", "The URL must use a host name, not an IP address.");
	}
	if (isLocalHostname(url.hostname)) {
		return refuse("local-host", "The URL must point to a public host.");
	}
	return { ok: true, url };
};
