/**
 * Single source of truth for the public origin used by canonical URLs,
 * sitemaps, robots.txt, RSS, and structured data.
 *
 * Set `SITE_URL` in one place (`.env`, the build environment, or the Worker
 * runtime environment) to move from localhost / `*.workers.dev` to a custom
 * production domain. When it is unset the requesting origin is used.
 */

const TRAILING_SLASHES = /\/+$/;
const MULTIPLE_SLASHES = /\/{2,}/;

function normalizeOrigin(value: unknown): URL | null {
	if (typeof value !== "string") return null;
	const raw = value.trim();
	if (!raw) return null;
	try {
		const parsed = new URL(raw);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
			return null;
		}
		return new URL(parsed.origin);
	} catch {
		return null;
	}
}

/** Configured `SITE_URL` from the runtime environment or Vite build env. */
export function getConfiguredSiteUrl(): URL | null {
	const runtimeSiteUrl =
		typeof process !== "undefined" && process.env
			? process.env.SITE_URL
			: undefined;
	const buildSiteUrl =
		typeof import.meta.env === "object" && import.meta.env
			? import.meta.env.SITE_URL
			: undefined;
	return normalizeOrigin(runtimeSiteUrl) ?? normalizeOrigin(buildSiteUrl);
}

/** Active public origin: configured `SITE_URL`, else the request origin. */
export function getSiteUrl(requestUrl: URL): URL {
	return getConfiguredSiteUrl() ?? new URL(requestUrl.origin);
}

/** Hosts that must never be indexed: localhost/loopback and `*.workers.dev`. */
export function isNonIndexHostname(hostname: string): boolean {
	const host = hostname.toLowerCase().replace(/\.$/, "");
	return (
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host === "127.0.0.1" ||
		host === "[::1]" ||
		host === "::1" ||
		host.endsWith(".workers.dev")
	);
}

/** True when the request host or configured `SITE_URL` is a staging host. */
export function isNoIndexEnvironment(requestUrl: URL): boolean {
	if (isNonIndexHostname(requestUrl.hostname)) return true;
	const configured = getConfiguredSiteUrl();
	return configured ? isNonIndexHostname(configured.hostname) : false;
}

/** Canonical pathname: no query string, no trailing slash except the root. */
export function normalizePathname(pathname: string): string {
	const collapsed = pathname.replace(MULTIPLE_SLASHES, "/") || "/";
	if (collapsed === "/") return "/";
	return collapsed.replace(TRAILING_SLASHES, "") || "/";
}

/** Self-referencing canonical for the current request, without its query. */
export function buildCanonicalUrl(requestUrl: URL): string {
	const site = getSiteUrl(requestUrl);
	const path = normalizePathname(requestUrl.pathname);
	return path === "/" ? `${site.origin}/` : `${site.origin}${path}`;
}

/** Resolve a root-relative path or absolute URL against the active origin. */
export function absoluteSiteUrl(requestUrl: URL, pathOrUrl: string): string {
	if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
	const site = getSiteUrl(requestUrl);
	const path = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
	return path === "/"
		? `${site.origin}/`
		: `${site.origin}${normalizePathname(path)}`;
}

export type RobotsDirective = "index, follow" | "noindex, nofollow";

/** Robots directive for the active environment and staging setting. */
export function getRobotsDirective(
	requestUrl: URL,
	staging = false,
): RobotsDirective {
	return staging || isNoIndexEnvironment(requestUrl)
		? "noindex, nofollow"
		: "index, follow";
}
