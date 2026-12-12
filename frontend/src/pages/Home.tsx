import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { Category, Product } from "../lib/types";
import SEO from "../components/SEO";
import CategoryTileGrid from "../components/CategoryTileGrid";
import ProductCard from "../components/ProductCard";
import ProductCardSkeleton from "../components/ProductCardSkeleton";
import { SITE_URL } from "../lib/siteUrl";

const SECTION_TITLES: Record<string, string> = {
  vegetables: "Fresh vegetables",
  fruits: "Fresh fruits",
  groceries: "Daily groceries",
  snacks: "Snacks & treats",
  "moms-best": "Mom's Best",
};

export default function Home() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [productsByCategory, setProductsByCategory] = useState<Record<string, Product[]>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const response = await api.get<Category[]>("/categories");
        const nextCategories = response.data || [];
        if (active) setCategories(nextCategories);
        const entries = await Promise.all(nextCategories.map(async (category) => {
          try {
            const result = await api.get("/products", {
              params: { category_slug: category.slug, page_size: 10, sort: "newest", in_stock_only: true },
            });
            return [category.slug, result.data?.items || []] as const;
          } catch {
            return [category.slug, []] as const;
          }
        }));
        if (active) setProductsByCategory(Object.fromEntries(entries));
      } catch {
        if (active) setCategories([]);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, []);

  return (
    <main className="pb-6 pt-1">
      <SEO
        title="JP's Best in Town | Every Mom's Choice"
        description="Fresh vegetables, fruits, groceries, snacks and homemade favourites from JP's Best in Town."
        keywords="fresh vegetables, fruits, groceries, homemade snacks, local grocery delivery"
        url={`${SITE_URL}/`}
      />

      <CategoryTileGrid variant="rail" />

      <div className="mx-auto max-w-6xl">
        {categories.map((category) => {
          const products = productsByCategory[category.slug] || [];
          if (!loading && products.length === 0) return null;
          const title = SECTION_TITLES[category.slug] || category.name;
          return (
            <section key={category.id} className="py-3" aria-label={title}>
              <div className="mb-3 flex items-center justify-between px-4">
                <h2 className="font-body text-base font-bold text-brand-ink sm:text-lg">{title}</h2>
                <Link to={`/category/${category.slug}`} className="font-body text-sm font-semibold text-brand-green hover:underline">
                  See all
                </Link>
              </div>
              <div className="flex gap-3 overflow-x-auto px-4 pb-2 scrollbar-hide">
                {loading
                  ? Array.from({ length: 4 }).map((_, i) => <ProductCardSkeleton key={i} />)
                  : products.map((product) => <ProductCard key={product.id} product={product} />)}
              </div>
            </section>
          );
        })}
        {!loading && categories.length === 0 && (
          <div className="mx-4 my-8 rounded-xl border border-dashed border-brand-line bg-white p-8 text-center">
            <h2 className="font-bold text-brand-ink">We're getting the shelves ready.</h2>
            <p className="mt-2 text-sm text-muted">Our local product selection will appear here soon.</p>
          </div>
        )}
      </div>
    </main>
  );
}
