import type { MetadataRoute } from "next";
import { canonicalUrl, paths } from "../lib/routes";

/**
 * `/robots.txt`.
 *
 * `/h/` is disallowed, and the pages under it also carry `noindex, follow` from
 * `generateMetadata`. Both, deliberately: `robots.txt` stops the crawl,
 * `noindex` stops the *indexing* of a URL discovered some other way — a link
 * from a forum post, a browser's telemetry, a toolbar. A share slug is a
 * capability URL whose enumeration resistance is the whole security model, and
 * a rule that only works if the crawler found it through us is not a rule.
 *
 * `/hands`, `/reports`, `/players`, `/analysis`, `/trainer`, `/aof` and `/auth` are one account's own screens behind RLS.
 * There is nothing on them for a signed-out crawler and nothing worth spending
 * crawl budget on — except `/analysis/learn`, the concept library, and
 * `/analysis/charts`, the preflop chart browser, which read no account data
 * and are allowed back in explicitly. Crawlers resolve a
 * conflict by the longest matching rule, so the `allow` wins under it.
 *
 * `/`, `/convert`, the concept library and the chart browser are the public surfaces in the sitemap,
 * with the forum threads and published hands.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", paths.analysisLearn(), paths.analysisCharts()],
      // `/embed/` duplicates `/p/` without its context; `/api/` is machinery.
      disallow: ["/h/", "/embed/", "/api/", paths.hands(), paths.reports(), paths.players(), paths.analysis(), paths.trainer(), paths.aof(), "/auth/"],
    },
    sitemap: canonicalUrl("/sitemap.xml"),
  };
}
