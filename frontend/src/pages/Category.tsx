import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { Category, Product, ProductListResponse } from "../lib/types";
import SEO from "../components/SEO";
import ProductCard from "../components/ProductCard";
import ProductCardSkeleton from "../components/ProductCardSkeleton";
import CategoryFilterBar from "../components/CategoryFilterBar";
import { SITE_URL } from "../lib/siteUrl";
import {
  DEFAULT_FILTERS,
  FILTER_PARAM_KEYS,
  countActiveFilters,
  filtersToParams,
  parseFilters,
  toApiParams,
  type ProductFilters,
} from "../lib/productFilters";

const PAGE_SIZE = 24;
type Status = "loading" | "ready" | "error";

export default function CategoryPage() {
  const { slug = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  // The URL is the source of truth: every filter change is a history entry,
  // so Back returns to the previous filter state and links are shareable.
  const filterQuery = searchParams.toString();
  const filters = parseFilters(searchParams);

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<Status>("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // Each request gets an id; responses for anything but the latest are dropped.
  const requestId = useRef(0);

  useEffect(() => {
    api
      .get<Category[]>("/categories")
      .then((res) => setCategories(res.data || []))
      .catch(() => setCategories([]));
  }, []);

  // Reload from the first page whenever the category or any filter changes.
  useEffect(() => {
    const id = ++requestId.current;
    setLoadingMore(false);
    setStatus("loading");
    const current = parseFilters(new URLSearchParams(filterQuery));
    api
      .get<ProductListResponse>("/products", { params: toApiParams(slug, current, PAGE_SIZE, 0) })
      .then((res) => {
        if (id !== requestId.current) return;
        setProducts(res.data.items || []);
        setTotal(res.data.total ?? 0);
        setStatus("ready");
      })
      .catch(() => {
        if (id === requestId.current) setStatus("error");
      });
  }, [slug, filterQuery, reloadKey]);

  const loadMore = () => {
    const id = ++requestId.current;
    setLoadingMore(true);
    api
      .get<ProductListResponse>("/products", {
        params: toApiParams(slug, filters, PAGE_SIZE, products.length),
      })
      .then((res) => {
        if (id !== requestId.current) return;
        setProducts((prev) => [...prev, ...(res.data.items || [])]);
        setTotal(res.data.total ?? 0);
      })
      .catch(() => undefined)
      .finally(() => {
        if (id === requestId.current) setLoadingMore(false);
      });
  };

  const updateFilters = (patch: Partial<ProductFilters>) => {
    const next = { ...filters, ...patch };
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      FILTER_PARAM_KEYS.forEach((key) => params.delete(key));
      Object.entries(filtersToParams(next)).forEach(([key, value]) => params.set(key, value));
      return params;
    });
  };

  // Clear all resets the filters but keeps the chosen sort order.
  const clearFilters = () => updateFilters({ ...DEFAULT_FILTERS, sort: filters.sort });

  const category = categories.find((c) => c.slug === slug);
  const title = category?.name ?? slug.replace(/-/g, " ");
  const activeCount = countActiveFilters(filters);
  const countText =
    status === "loading" && products.length === 0
      ? "Loading…"
      : `${total} ${total === 1 ? "item" : "items"}`;

  return (
    <div className="px-4 pb-8 pt-3 md:px-6">
      <SEO
        title={`${title} - Buy Online at Best Prices`}
        description={`Shop ${title} online at JP's Best in Town. Browse local food favourites and everyday essentials.`}
        keywords={`${title}, buy ${title} online, local grocery delivery`}
        url={`${SITE_URL}/category/${slug}`}
      />

      {/* Category pills stay pinned under the header. */}
      <div className="sticky top-[7.9rem] z-20 -mx-4 border-b border-brand-line bg-brand-page px-4 py-2.5 md:top-[7.25rem] md:-mx-6 md:px-6">
        <nav aria-label="Categories" className="scrollbar-hide flex gap-2 overflow-x-auto md:flex-wrap md:overflow-visible">
          {categories.map((c) => {
            const isCurrent = c.slug === slug;
            return (
              <Link
                key={c.id}
                to={`/category/${c.slug}`}
                aria-current={isCurrent ? "page" : undefined}
                className={`shrink-0 whitespace-nowrap rounded-full border px-4 py-1.5 font-body text-sm font-semibold transition-colors ${
                  isCurrent
                    ? "border-brand-green bg-brand-green text-white"
                    : "border-brand-line bg-white text-brand-ink hover:border-brand-ink"
                }`}
              >
                {c.name}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="mt-4 flex items-baseline justify-between gap-3">
        <h1 className="font-display text-xl font-bold capitalize text-brand-ink sm:text-2xl">{title}</h1>
        <p className="shrink-0 font-body text-xs text-muted" aria-live="polite">
          {countText}
        </p>
      </div>

      <div className="mt-3">
        <CategoryFilterBar filters={filters} onChange={updateFilters} onClear={clearFilters} />
      </div>

      <div className="mt-4">
        {status === "error" && products.length === 0 ? (
          <div role="alert" className="rounded-xl border border-brand-line bg-white p-6 text-center">
            <p className="font-body text-sm font-semibold text-brand-ink">We couldn&apos;t load these products.</p>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="mt-3 rounded-lg bg-brand-green px-4 py-2 font-body text-sm font-bold text-white"
            >
              Try again
            </button>
          </div>
        ) : status === "loading" && products.length === 0 ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" aria-hidden="true">
            {Array.from({ length: 8 }).map((_, i) => (
              <ProductCardSkeleton key={i} compact={false} />
            ))}
          </div>
        ) : products.length === 0 ? (
          <div className="rounded-xl border border-dashed border-brand-line bg-white p-8 text-center">
            <p className="font-body text-sm font-semibold text-brand-ink">No items match these filters.</p>
            {activeCount > 0 && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-3 font-body text-sm font-semibold text-brand-green hover:underline"
              >
                Clear all filters
              </button>
            )}
          </div>
        ) : (
          <>
            <div
              className={`grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 ${
                status === "loading" ? "opacity-50" : ""
              }`}
            >
              {products.map((p) => (
                <ProductCard key={p.id} product={p} compact={false} />
              ))}
            </div>
            {products.length < total && (
              <button
                type="button"
                onClick={loadMore}
                disabled={loadingMore}
                className="mx-auto mt-8 block rounded-lg bg-brand-green px-6 py-2.5 font-body text-sm font-bold text-white disabled:opacity-60"
              >
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
