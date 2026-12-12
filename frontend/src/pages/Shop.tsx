import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Category } from "../lib/types";
import SEO from "../components/SEO";
import CategoryTileGrid, { CategoryTileGridSkeleton } from "../components/CategoryTileGrid";
import { SITE_URL } from "../lib/siteUrl";

/**
 * Landing page for the mobile "Shop" tab: every category as a tile. The list
 * comes from the API, so categories added by admins show up here.
 */
export default function Shop() {
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api
      .get<Category[]>("/categories")
      .then((res) => setCategories(res.data || []))
      .catch(() => setFailed(true));
  }, []);

  return (
    <div className="mx-auto max-w-6xl px-4 py-4 md:px-6">
      <SEO
        title="Shop groceries | JP's Best in Town"
        description="Browse fresh vegetables, fruits, groceries, snacks and homemade favourites."
        url={`${SITE_URL}/shop`}
      />
      <h1 className="mb-4 font-display text-xl font-bold text-brand-ink">Shop by category</h1>
      {failed ? (
        <p className="font-body text-sm text-muted">Categories could not be loaded. Please try again.</p>
      ) : categories === null ? (
        <CategoryTileGridSkeleton />
      ) : (
        <CategoryTileGrid categories={categories} />
      )}
    </div>
  );
}
