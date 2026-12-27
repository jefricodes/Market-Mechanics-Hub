import { defineMiddleware } from "astro:middleware";
import { isNoIndexEnvironment } from "./utils/site-url";

/**
 * Prevent search engines from indexing staging hosts even on responses that
 * bypass the HTML head (XML feeds, redirects, media, etc.).
 */
export const onRequest = defineMiddleware(async (context, next) => {
	const response = await next();

	if (context.url.pathname.startsWith("/_emdash/")) {
		return response;
	}

	const headers = new Headers(response.headers);
	headers.set(
		"X-Robots-Tag",
		isNoIndexEnvironment(context.url) ? "noindex, nofollow" : "index, follow",
	);

	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
});
