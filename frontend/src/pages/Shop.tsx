import SEO from "../components/SEO";
import CategoryTileGrid from "../components/CategoryTileGrid";
import { SITE_URL } from "../lib/siteUrl";

/**
 * Landing page for the mobile "Shop" tab. That tab used to link straight to
 * /category/vegetables, so "Shop" meant "one category only". This lists every category
 * (the list comes from the API, so categories added by admins show up here).
 */
export default function Shop() {
  return (
    <div className="mx-auto max-w-6xl">
      <SEO
        title="Shop groceries | JP's Best in Town"
        description="Browse fresh vegetables, fruits, groceries, snacks and homemade favourites."
        url={`${SITE_URL}/shop`}
      />
      <CategoryTileGrid variant="grid" />
    </div>
  );
}
