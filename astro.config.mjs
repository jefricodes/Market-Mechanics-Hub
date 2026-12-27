import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";
import { d1, r2 } from "@emdash-cms/cloudflare";
import { defineConfig, fontProviders } from "astro/config";
import emdash from "emdash/astro";
import { Features } from "lightningcss";
import { loadEnv } from "vite";

// Single public origin configuration shared with runtime helpers, canonical
// URLs, sitemap, robots.txt, RSS and EmDash's structured data. Set SITE_URL
// in `.env` (or the build environment) to move to a custom domain.
function resolveSiteUrl() {
	const raw = process.env.SITE_URL || loadEnv("production", process.cwd(), "").SITE_URL;
	if (!raw) return undefined;
	try {
		const parsed = new URL(raw);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
		return parsed.origin;
	} catch {
		return undefined;
	}
}

const siteUrl = resolveSiteUrl();

export default defineConfig({
	output: "server",
	adapter: cloudflare(),
	...(siteUrl ? { site: siteUrl } : {}),
	image: {
		layout: "constrained",
		responsiveStyles: true,
	},
	vite: {
		css: {
			// Keep light-dark() native so the footer theme switcher works in
			// production. For older browsers, Lightning CSS otherwise rewrites
			// it into variables that follow only prefers-color-scheme, which the
			// :root.light / :root.dark color-scheme rules in Base.astro can't
			// reach. Browsers without light-dark() get the light fallback in
			// tokens.css.
			lightningcss: { exclude: Features.LightDark },
		},
	},
	integrations: [
		react(),
		emdash({
			database: d1({ binding: "DB", session: "auto", coalesce: true }),
			storage: r2({ binding: "MEDIA" }),
			...(siteUrl ? { siteUrl } : {}),
		}),
	],
	fonts: [
		{
			provider: fontProviders.google(),
			name: "Plus Jakarta Sans",
			cssVariable: "--font-body",
			weights: [400, 500, 600, 700],
			fallbacks: ["sans-serif"],
		},
		{
			provider: fontProviders.google(),
			name: "Newsreader",
			cssVariable: "--font-heading",
			weights: [400, 500, 600, 700],
			fallbacks: ["Georgia", "serif"],
		},
		{
			provider: fontProviders.google(),
			name: "JetBrains Mono",
			cssVariable: "--font-mono",
			weights: [400, 500, 600],
			fallbacks: ["monospace"],
		},
	],
	devToolbar: { enabled: false },
});
