import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = process.env.VITE_API_URL || "http://localhost:8000/api";
const BASE_URL = process.env.VITE_SITE_URL || "https://YOUR-DOMAIN.example";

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

async function generateSitemap() {
  console.log("???  Generating sitemap...");

  const [categories, collections, productsRes] = await Promise.all([
    fetchJSON("/categories"),
    fetchJSON("/collections"),
    fetchJSON("/products?page_size=1000"),
  ]);

  const products = productsRes?.items || productsRes || [];

  const urls = [
    { loc: BASE_URL, priority: 1.0, changefreq: "daily" },
    { loc: BASE_URL + "/collection/flash-deals", priority: 0.9, changefreq: "daily" },
  ];

  for (const cat of categories) {
    urls.push({
      loc: BASE_URL + "/category/" + cat.slug,
      priority: 0.8,
      changefreq: "weekly",
    });
  }

  for (const col of collections) {
    if (col.slug !== "flash-deals") {
      urls.push({
        loc: BASE_URL + "/collection/" + col.slug,
        priority: 0.7,
        changefreq: "weekly",
      });
    }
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
    { loc: BASE_URL + "/returns", priority: 0.3, changefreq: "monthly" }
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