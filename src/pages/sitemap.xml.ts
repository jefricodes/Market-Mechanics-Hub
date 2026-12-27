import type { APIRoute } from "astro";
import {
	getEmDashCollection,
	getSiteSettings,
	getTaxonomyTerms,
	type TaxonomyTerm,
} from "emdash";

import { getSiteUrl, isNoIndexEnvironment } from "../utils/site-url";

const AMP = /&/g;
const LT = /</g;
const GT = />/g;
const QUOT = /"/g;
const APOS = /'/g;

function escapeXml(value: string): string {
	return value
		.replace(AMP, "&amp;")
		.replace(LT, "&lt;")
		.replace(GT, "&gt;")
		.replace(QUOT, "&quot;")
		.replace(APOS, "&apos;");
}

function flattenTerms(terms: TaxonomyTerm[]): TaxonomyTerm[] {
	const result: TaxonomyTerm[] = [];
	for (const term of terms) {
		if ((term.count ?? 0) > 0) result.push(term);
		if (term.children?.length) result.push(...flattenTerms(term.children));
	}
	return result;
}

interface SitemapEntry {
	loc: string;
	lastmod?: string;
}

export const GET: APIRoute = async ({ url }) => {
	const siteUrl = getSiteUrl(url).origin;
	let staging = isNoIndexEnvironment(url);
	try {
		staging = staging || Boolean((await getSiteSettings()).staging);
	} catch {
		// Environment guard above still applies.
	}

	const [postsResult, pagesResult, tagsResult, categoriesResult] =
		await Promise.all([
			getEmDashCollection("posts", {
				orderBy: { published_at: "desc" },
				limit: 1000,
			}),
			getEmDashCollection("pages", { limit: 1000 }),
			getTaxonomyTerms("tag", { includeCounts: true }),
			getTaxonomyTerms("category", { includeCounts: true }),
		]);

	const entries = new Map<string, SitemapEntry>();

	const add = (path: string, lastmod?: Date | string | null) => {
		const normalizedPath = path.startsWith("/") ? path : `/${path}`;
		const loc =
			normalizedPath === "/"
				? `${siteUrl}/`
				: `${siteUrl}${normalizedPath.replace(/\/+$/, "")}`;
		if (entries.has(loc)) return;
		let lastModified: string | undefined;
		if (lastmod instanceof Date && !Number.isNaN(lastmod.getTime())) {
			lastModified = lastmod.toISOString();
		} else if (typeof lastmod === "string" && lastmod.trim()) {
			const parsed = new Date(lastmod);
			lastModified = Number.isNaN(parsed.getTime())
				? undefined
				: parsed.toISOString();
		}
		entries.set(loc, { loc, lastmod: lastModified });
	};

	// Core public routes
	add("/");
	add("/posts");

	// Published posts, trust pages, and author profiles
	const authorSlugs = new Set<string>();
	for (const post of postsResult.entries) {
		add(`/posts/${post.id}`, post.data.updatedAt);
		for (const credit of post.data.bylines ?? []) {
			if (credit.byline?.slug) authorSlugs.add(credit.byline.slug);
		}
		if (post.data.byline?.slug) authorSlugs.add(post.data.byline.slug);
	}
	for (const page of pagesResult.entries) {
		add(`/${page.id}`, page.data.updatedAt);
	}
	for (const slug of authorSlugs) {
		add(`/authors/${slug}`);
	}

	// Only include taxonomy archives that actually have published posts.
	for (const term of flattenTerms(tagsResult)) {
		add(`/tag/${term.slug}`);
	}
	for (const term of flattenTerms(categoriesResult)) {
		add(`/category/${term.slug}`);
	}

	const urls = [...entries.values()].map((entry) => {
		const lastmod = entry.lastmod
			? `\n    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`
			: "";
		return `  <url>\n    <loc>${escapeXml(entry.loc)}</loc>${lastmod}\n  </url>`;
	});

	const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;

	return new Response(xml, {
		status: 200,
		headers: {
			"Content-Type": "application/xml; charset=utf-8",
			"Cache-Control": staging ? "no-store" : "public, max-age=3600",
		},
	});
};
