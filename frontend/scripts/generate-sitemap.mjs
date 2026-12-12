import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = process.env.VITE_API_URL || "http://localhost:8000/api";
const BASE_URL = process.env.VITE_SITE_URL || "https://jpsbestintowngreens.vercel.app";

async function fetchJSON(endpoint) {
  try {
    const res = await fetch(API_BASE + endpoint);
    if (!res.ok) throw new Error("HTTP " + res.status + " for " + API_BASE + endpoint);
    return await res.json();
  } catch (err) {
    // A flaky/erroring backend at build time should degrade the sitemap
    // (skip whatever this endpoint would have contributed), not fail the
    // entire frontend deployment — the site itself doesn't depend on
    // sitemap.xml to function, only search engines do, and a slightly
    // stale/incomplete sitemap on one deploy is far cheaper than blocking
    // every other change from shipping until the backend happens to be
    // perfectly healthy at this exact moment.
    console.warn("Sitemap: failed to fetch " + endpoint + " — " + err.message);
    return [];
  }
}

function formatDate(dateStr) {
  if (!dateStr) return "";
  try {
    return new Date(dateStr).toISOString().split("T")[0];
  } catch {
    return "";
  }
}

// The products endpoint returns at most 100 per request, so page through it.
// Requesting more than the cap is rejected, which previously left the sitemap
// with no product URLs at all.
async function fetchAllProducts() {
  const all = [];
  for (let offset = 0; offset < 100000; offset += 100) {
    const res = await fetchJSON("/products?limit=100&offset=" + offset);
    const items = res?.items || [];
    all.push(...items);
    if (items.length < 100) break;
  }
  return all;
}

async function generateSitemap() {
  console.log("???  Generating sitemap...");

  const categories = await fetchJSON("/categories");
  const products = await fetchAllProducts();

  const urls = [
    { loc: BASE_URL, priority: 1.0, changefreq: "daily" },
  ];

  for (const cat of categories) {
    urls.push({
      loc: BASE_URL + "/category/" + cat.slug,
      priority: 0.8,
      changefreq: "weekly",
    });
  }

  for (const prod of products) {
    urls.push({
      loc: BASE_URL + "/product/" + prod.slug,
      priority: 0.6,
      changefreq: "weekly",
      lastmod: prod.updated_at || prod.created_at,
    });
  }

  urls.push(
    { loc: BASE_URL + "/about", priority: 0.3, changefreq: "monthly" },
    { loc: BASE_URL + "/terms", priority: 0.3, changefreq: "monthly" },
    { loc: BASE_URL + "/privacy", priority: 0.3, changefreq: "monthly" },
    { loc: BASE_URL + "/shipping", priority: 0.3, changefreq: "monthly" },
    { loc: BASE_URL + "/faqs", priority: 0.3, changefreq: "monthly" },
    { loc: BASE_URL + "/contact", priority: 0.3, changefreq: "monthly" }
  );

  const urlEntries = urls
    .map((u) => {
      const lastmod = u.lastmod
        ? "    <lastmod>" + formatDate(u.lastmod) + "</lastmod>\n"
        : "";
      return (
        "  <url>\n" +
        "    <loc>" + u.loc + "</loc>\n" +
        lastmod +
        "    <changefreq>" + u.changefreq + "</changefreq>\n" +
        "    <priority>" + u.priority.toFixed(1) + "</priority>\n" +
        "  </url>"
      );
    })
    .join("\n");

  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urlEntries +
    "\n</urlset>";

  const outputPath = path.resolve(__dirname, "../public/sitemap.xml");
  fs.writeFileSync(outputPath, xml);
  console.log("? Sitemap generated: " + urls.length + " URLs ? " + outputPath);
}

generateSitemap().catch((err) => {
  console.error("? Sitemap generation failed:", err);
  process.exit(1);
});