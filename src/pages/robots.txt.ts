import type { APIRoute } from "astro";
import { getSiteSettings, type SiteSettings } from "emdash";

import { getSiteUrl, isNoIndexEnvironment } from "../utils/site-url";

const AI_TRAINING_CRAWLERS = [
	"Amazonbot",
	"Applebot-Extended",
	"Bytespider",
	"CCBot",
	"ClaudeBot",
	"Google-Extended",
	"GPTBot",
	"meta-externalagent",
];

/**
 * `Content-Signal` is not a rule, so the empty `Disallow:` closes the `*`
 * group; without a rule, crawlers merge it with the next group.
 */
const AI_TRAINING_RULES = [
	"# Disallow AI training",
	"User-agent: *",
	"Content-Signal: search=yes, ai-train=no",
	"Disallow:",
	...AI_TRAINING_CRAWLERS.flatMap((agent) => [
		"",
		`User-agent: ${agent}`,
		"Disallow: /",
	]),
].join("\n");

export const GET: APIRoute = async ({ url }) => {
	let settings: Partial<SiteSettings> = {};
	try {
		settings = await getSiteSettings();
	} catch {
		// Fall through to production defaults if site settings are unavailable.
	}

	const siteUrl = getSiteUrl(url).origin;
	const sitemapUrl = `${siteUrl}/sitemap.xml`;
	const staging = Boolean(settings.staging) || isNoIndexEnvironment(url);
	const disallowAiTraining = settings.seo?.disallowAiTraining === true;

	let content: string;
	if (settings.seo?.robotsTxt) {
		content = settings.seo.robotsTxt;
		if (disallowAiTraining) {
			content = `${content.trimEnd()}\n\n${AI_TRAINING_RULES}\n`;
		}
		if (!content.toLowerCase().includes("sitemap:")) {
			content = `${content.trimEnd()}\n\nSitemap: ${sitemapUrl}\n`;
		}
	} else {
		// Staging keeps crawl access open so crawlers can read the noindex
		// meta/header; blocking here would hide the noindex signal.
		const statusLine = staging
			? "# Environment: staging / preview — pages are served with noindex, nofollow."
			: "# Environment: production — indexable pages.";
		const lines = [
			statusLine,
			"User-agent: *",
			"Allow: /",
			"",
			"# Disallow admin and API routes",
			"Disallow: /_emdash/",
			"",
			...(disallowAiTraining ? [AI_TRAINING_RULES, ""] : []),
			`Sitemap: ${sitemapUrl}`,
			"",
		];
		content = lines.join("\n");
	}

	return new Response(content, {
		status: 200,
		headers: {
			"Content-Type": "text/plain; charset=utf-8",
			"Cache-Control": staging ? "no-store" : "public, max-age=86400",
		},
	});
};
