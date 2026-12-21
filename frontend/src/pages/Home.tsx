import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { HomeResponse } from "../lib/types";
import SEO from "../components/SEO";
import CategoryTileGrid, { CategoryTileGridSkeleton } from "../components/CategoryTileGrid";
import ProductRail from "../components/ProductRail";
import PromoCarousel from "../components/PromoCarousel";
import ComboRail from "../components/ComboRail";
import ProductCardSkeleton from "../components/ProductCardSkeleton";
import { SITE_URL } from "../lib/siteUrl";

type Status = "loading" | "ready" | "error";

export default function Home() {
  const [data, setData] = useState<HomeResponse | null>(null);
  const [status, setStatus] = useState<Status>("loading");

  const load = useCallback(() => {
    setStatus("loading");
    api
      .get<HomeResponse>("/home")
      .then((res) => {
        setData({
          categories: res.data?.categories ?? [],
          bestsellers: res.data?.bestsellers ?? [],
          rails: res.data?.rails ?? [],
        });
        setStatus("ready");
      })
      .catch(() => setStatus("error"));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const categories = data?.categories ?? [];
  const bestsellers = data?.bestsellers ?? [];
  // Rails with no products are hidden rather than shown as empty headings.
  const rails = (data?.rails ?? []).filter((rail) => rail.products.length > 0);
  const taglineFor = (slug: string) => categories.find((c) => c.slug === slug)?.tagline;

  return (
    <main className="mx-auto max-w-[1800px] pb-8 pt-3">
      <SEO
        title="DailyGrabs | Every Mom's Choice"
        description="Fresh vegetables, fruits, groceries, snacks and homemade favourites from DailyGrabs."
        keywords="fresh vegetables, fruits, groceries, homemade snacks, local grocery delivery"
        url={`${SITE_URL}/`}
      />

      <PromoCarousel />

      <section aria-labelledby="shop-by-category-heading" className="px-4 md:px-6">
        <h2 id="shop-by-category-heading" className="mb-3 font-body text-base font-bold text-brand-ink sm:text-lg">
          Shop by category
        </h2>
        {status === "loading" && <CategoryTileGridSkeleton horizontal />}
        {status === "ready" && categories.length > 0 && <CategoryTileGrid categories={categories} horizontal />}
      </section>

      <ComboRail />

      {status === "error" && (
        <div role="alert" className="mx-4 my-8 rounded-xl border border-brand-line bg-white p-6 text-center md:mx-auto md:max-w-md">
          <p className="font-body text-sm font-semibold text-brand-ink">We couldn&apos;t load the shop right now.</p>
          <button
            type="button"
            onClick={load}
            className="mt-3 rounded-lg bg-brand-green px-4 py-2 font-body text-sm font-bold text-white"
          >
            Try again
          </button>
        </div>
      )}

      {status === "loading" && (
        <>
          {[0, 1].map((row) => (
            <div key={row} className="px-4 py-3 md:px-6" aria-hidden="true">
              <div className="mb-3 h-5 w-40 animate-pulse rounded bg-brand-page" />
              <div className="flex gap-3 overflow-hidden">
                {Array.from({ length: 4 }).map((_, i) => (
                  <ProductCardSkeleton key={i} />
                ))}
              </div>
            </div>
          ))}
        </>
      )}

      {status === "ready" && (
        <>
          {bestsellers.length > 0 && <ProductRail title="Bestsellers" products={bestsellers} />}
          {rails.map((rail) => (
            <ProductRail
              key={rail.category.slug}
              title={rail.category.name}
              tagline={taglineFor(rail.category.slug)}
              seeAllHref={`/category/${rail.category.slug}`}
              products={rail.products}
            />
          ))}
          {bestsellers.length === 0 && rails.length === 0 && (
            <div className="mx-4 my-8 rounded-xl border border-dashed border-brand-line bg-white p-8 text-center">
              <h2 className="font-bold text-brand-ink">We&apos;re getting the shelves ready.</h2>
              <p className="mt-2 text-sm text-muted">Our local product selection will appear here soon.</p>
            </div>
          )}
        </>
      )}
    </main>
  );
}
