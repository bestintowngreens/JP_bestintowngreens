import { useEffect, useState } from "react";
import { useParams, useLocation } from "react-router-dom";
import { SlidersHorizontal, ArrowUpDown, X } from "lucide-react";
import { api } from "../lib/api";
import { Product } from "../lib/types";
import SEO from "../components/SEO";
import ProductCard from "../components/ProductCard";
import ProductCardSkeleton from "../components/ProductCardSkeleton";
import EmptyProducts from "../components/EmptyProducts";
import Breadcrumb from "../components/Breadcrumb";
import { SITE_URL } from "../lib/siteUrl";

const SORT_OPTIONS = [
  { value: "newest", label: "Newest" },
  { value: "price_asc", label: "Price: Low to High" },
  { value: "price_desc", label: "Price: High to Low" },
  { value: "discount", label: "Discount: High to Low" },
  { value: "rating", label: "Customer Rating" },
];

// Backed by the real query params the /products endpoint accepts
// (min_price / max_price / in_stock_only) — see app/routers/products.py.
const PRICE_BUCKETS = [
  { id: "under-999", label: "Under ₹999", min: undefined, max: 999 },
  { id: "999-1999", label: "₹999 – ₹1999", min: 999, max: 1999 },
  { id: "1999-3999", label: "₹1999 – ₹3999", min: 1999, max: 3999 },
  { id: "above-3999", label: "Above ₹3999", min: 3999, max: undefined },
] as const;

// BUGFIX: this used to say "The API has no rating filter, so this is
// applied client-side against whatever page of results has already
// loaded" — that meant filtering to "4★+" on a 200-product category only
// ever checked the ~24 products already on-screen, silently hiding
// everything else that matched. min_rating is now a real backend query
// param (see products.py), so this filters the whole catalog correctly.
const RATING_OPTIONS = [
  { value: 4, label: "4★ & above" },
  { value: 3, label: "3★ & above" },
];

export default function Category() {
  const { slug } = useParams();
  const location = useLocation();
  const isCollection = location.pathname.startsWith("/collection/");
  // "Flash Deals" isn't a curated merchandising collection — it's every
  // product the admin has flagged is_flash_deal=true (same flag that
  // drives the countdown badge/ribbon everywhere else). Routing it through
  // the admin-curated `collections` table meant a product could show the
  // flash-deal badge site-wide yet never appear on the page its own badge
  // links to, unless someone had *also* manually added it to a
  // "flash-deals" collection row. This now reuses the same real product
  // query (with the usual filters/sort/pagination) as every other
  // is_flash_deal consumer, so the two are never able to drift apart.
  const isFlashDeals = isCollection && slug === "flash-deals";
  const [products, setProducts] = useState<Product[]>([]);
  const [sort, setSort] = useState("newest");
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [categoryName, setCategoryName] = useState("");
  const [loading, setLoading] = useState(true);

  const [priceBucket, setPriceBucket] = useState<string | null>(null);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [minRating, setMinRating] = useState<number | null>(null);
  const [availableBrands, setAvailableBrands] = useState<string[]>([]);
  const [selectedBrands, setSelectedBrands] = useState<string[]>([]);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [mobileSortOpen, setMobileSortOpen] = useState(false);

  const activeBucket = PRICE_BUCKETS.find((b) => b.id === priceBucket);

  // Live subcategory + brand facets for this category — only values with
  // at least one active product come back.
  useEffect(() => {
    setSelectedBrands([]);
    if (isCollection || !slug) {
      setAvailableBrands([]);
      return;
    }
    api.get("/products/brands", { params: { category_slug: slug } }).then((res) => setAvailableBrands(res.data)).catch(() => setAvailableBrands([]));
  }, [slug, isCollection]);

  const toggleBrand = (b: string) => {
    setSelectedBrands((prev) => (prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]));
  };

  useEffect(() => {
    setPage(1);
    setProducts([]);
  }, [slug, sort, priceBucket, inStockOnly, minRating, selectedBrands]);

  useEffect(() => {
    setLoading(true);

    if (isFlashDeals) {
      // Real product query, not the curated-collections endpoint — see
      // isFlashDeals above for why. Same filters/sort/pagination as a
      // normal category browse, just scoped to is_flash_deal=true instead
      // of a category_slug.
      api
        .get("/products", {
          params: {
            is_flash_deal: true,
            sort,
            page,
            min_price: activeBucket?.min,
            max_price: activeBucket?.max,
            in_stock_only: inStockOnly || undefined,
            min_rating: minRating || undefined,
            brand: selectedBrands.length ? selectedBrands.join(",") : undefined,
          },
        })
        .then((res) => {
          setProducts((prev) => (page === 1 ? res.data.items : [...prev, ...res.data.items]));
          setTotal(res.data.total);
          setCategoryName("Flash Deals");
        })
        .finally(() => setLoading(false));
      return;
    }

    if (isCollection) {
      api.get(`/collections/${slug}/products`, { params: { limit: 60 } }).then((res) => {
        setProducts(res.data);
        setTotal(res.data.length);
        setCategoryName(slug?.replace(/-/g, " ") || "");
      }).finally(() => setLoading(false));
      return;
    }
    api
      .get("/products", {
        params: {
          category_slug: slug,
          sort,
          page,
          min_price: activeBucket?.min,
          max_price: activeBucket?.max,
          in_stock_only: inStockOnly || undefined,
          min_rating: minRating || undefined,
          brand: selectedBrands.length ? selectedBrands.join(",") : undefined,
        },
      })
      .then((res) => {
        setProducts((prev) => (page === 1 ? res.data.items : [...prev, ...res.data.items]));
        setTotal(res.data.total);
      });
    api.get(`/categories/${slug}`).then((res) => {
      setCategoryName(res.data.name || slug?.replace(/-/g, " "));
    }).catch(() => {
      setCategoryName(slug?.replace(/-/g, " ") || "");
    }).finally(() => setLoading(false));
    // activeBucket is derived fresh from priceBucket each render, not a stable
    // reference, so it's intentionally left out of the deps below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, sort, page, isCollection, isFlashDeals, priceBucket, inStockOnly, minRating, selectedBrands]);

  const pageTitle = isCollection
    ? slug?.replace(/-/g, " ")
    : categoryName || slug?.replace(/-/g, " ");

  const breadcrumbCrumbs = isCollection
    ? [{ label: "Collections", href: "/" }, { label: pageTitle || "" }]
    : [{ label: pageTitle || "" }];

  // No client-side re-filtering here anymore — min_rating (and everything
  // else) is now a real backend param, so `products` IS the correct set.
  const visibleProducts = products;

  const hasActiveFilters = priceBucket || inStockOnly || minRating || selectedBrands.length > 0;
  const activeFilterCount = [
    priceBucket,
    inStockOnly || null,
    minRating,
    ...selectedBrands,
  ].filter(Boolean).length;

  const clearFilters = () => {
    setPriceBucket(null);
    setInStockOnly(false);
    setMinRating(null);
    setSelectedBrands([]);
  };

  return (
    <div className="px-4 py-6">
      <SEO
        title={`${pageTitle} - Buy Online at Best Prices`}
        description={`Shop ${pageTitle} online at JP's Best in Town. Browse local food favourites and everyday essentials.`}
        keywords={`${pageTitle}, buy ${pageTitle} online, local grocery delivery`}
        url={`${SITE_URL}${location.pathname}`}
      />

      <Breadcrumb crumbs={breadcrumbCrumbs} />

      <div className="mb-5 flex items-end justify-between">
        <h1 className="font-display text-2xl font-bold capitalize text-ink">
          {pageTitle}
        </h1>
        <span className="font-body text-xs text-muted">
          {loading ? "Loading..." : `${total} items`}
        </span>
      </div>

      {/* Mobile Filter/Sort bar — thumb-reachable, sticky just under the
          top nav. Desktop keeps the sidebar + inline sort select below;
          this only renders on small screens. */}
      <div className="sticky top-[7.9rem] z-20 -mx-4 mb-4 grid grid-cols-2 divide-x divide-border border-y border-border bg-white md:hidden">
        <button
          onClick={() => setMobileFilterOpen(true)}
          className="flex items-center justify-center gap-1.5 py-3 font-body text-xs font-semibold text-ink"
        >
          <SlidersHorizontal size={14} />
          Filter
          {activeFilterCount > 0 && (
            <span className="ml-0.5 rounded-full bg-pink px-1.5 py-0.5 text-[10px] font-bold text-white">
              {activeFilterCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setMobileSortOpen(true)}
          className="flex items-center justify-center gap-1.5 py-3 font-body text-xs font-semibold text-ink"
        >
          <ArrowUpDown size={14} />
          Sort: {SORT_OPTIONS.find((o) => o.value === sort)?.label}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-[220px_1fr]">
        {/* Filters sidebar — desktop only; mobile uses the bottom-sheet
            triggered by the Filter bar above. */}
        <aside className="hidden border border-border bg-panel p-4 md:block h-fit">
          <div className="mb-3 flex items-center justify-between border-b border-border pb-3">
            <h2 className="font-body text-xs font-bold uppercase tracking-wide text-ink">
              Filters
            </h2>
            {hasActiveFilters && (
              <button
                onClick={clearFilters}
                className="font-body text-[11px] font-semibold text-pink hover:underline"
              >
                Clear all
              </button>
            )}
          </div>

          {availableBrands.length > 0 && (
            <div className="mb-5">
              <p className="mb-2 font-body text-xs font-bold text-ink">Brand</p>
              <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                {availableBrands.map((b) => (
                  <button
                    key={b}
                    onClick={() => toggleBrand(b)}
                    className={`rounded-full border px-3 py-1.5 font-body text-xs transition-colors ${
                      selectedBrands.includes(b)
                        ? "border-pink bg-pink/10 text-pink"
                        : "border-border text-ink hover:border-ink"
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mb-5">
            <p className="mb-2 font-body text-xs font-bold text-ink">Price</p>
            <div className="flex flex-wrap gap-1.5">
              {PRICE_BUCKETS.map((b) => (
                <button
                  key={b.id}
                  onClick={() => setPriceBucket(priceBucket === b.id ? null : b.id)}
                  className={`rounded-full border px-3 py-1.5 font-body text-xs transition-colors ${
                    priceBucket === b.id
                      ? "border-pink bg-pink/10 text-pink"
                      : "border-border text-ink hover:border-ink"
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mb-5">
            <p className="mb-2 font-body text-xs font-bold text-ink">Rating</p>
            <div className="flex flex-wrap gap-1.5">
              {RATING_OPTIONS.map((r) => (
                <button
                  key={r.value}
                  onClick={() => setMinRating(minRating === r.value ? null : r.value)}
                  className={`rounded-full border px-3 py-1.5 font-body text-xs transition-colors ${
                    minRating === r.value
                      ? "border-pink bg-pink/10 text-pink"
                      : "border-border text-ink hover:border-ink"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="flex items-center gap-2 font-body text-xs font-semibold text-ink">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={(e) => setInStockOnly(e.target.checked)}
                className="h-3.5 w-3.5 accent-pink"
              />
              In stock only
            </label>
          </div>
        </aside>

        {/* Product grid */}
        <div>
          <div className="mb-4 hidden items-center justify-end md:flex">
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="border border-border bg-white px-3 py-1.5 font-body text-xs outline-none focus:border-ink"
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {loading ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {Array.from({ length: 8 }).map((_, i) => (
                <ProductCardSkeleton key={i} compact={false} />
              ))}
            </div>
          ) : visibleProducts.length === 0 ? (
            <EmptyProducts />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {visibleProducts.map((p) => (
                  <ProductCard key={p.id} product={p} compact={false} />
                ))}
              </div>
              {total > products.length && (
                <button
                  onClick={() => setPage((p) => p + 1)}
                  className="mx-auto mt-8 block bg-pink px-6 py-2.5 font-body text-sm font-semibold text-white transition-colors hover:bg-pink/90"
                >
                  Load more
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Mobile Sort bottom sheet */}
      {mobileSortOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:hidden" onClick={() => setMobileSortOpen(false)}>
          <div className="w-full rounded-t-card bg-white p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-ink">Sort by</h2>
              <button onClick={() => setMobileSortOpen(false)}>
                <X size={18} className="text-ink/60" />
              </button>
            </div>
            <div className="space-y-1">
              {SORT_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  onClick={() => {
                    setSort(o.value);
                    setMobileSortOpen(false);
                  }}
                  className={`block w-full rounded-card px-3 py-2.5 text-left font-body text-sm ${
                    sort === o.value ? "bg-pink/10 font-semibold text-pink" : "text-ink"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Filter bottom sheet — same facets as the desktop sidebar,
          just full-height and thumb-reachable with a sticky Apply bar. */}
      {mobileFilterOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:hidden" onClick={() => setMobileFilterOpen(false)}>
          <div
            className="flex max-h-[85vh] w-full flex-col rounded-t-card bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border p-4">
              <h2 className="font-display text-sm font-bold text-ink">Filters</h2>
              <div className="flex items-center gap-3">
                {hasActiveFilters && (
                  <button onClick={clearFilters} className="font-body text-xs font-semibold text-pink">
                    Clear all
                  </button>
                )}
                <button onClick={() => setMobileFilterOpen(false)}>
                  <X size={18} className="text-ink/60" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              {availableBrands.length > 0 && (
                <div className="mb-5">
                  <p className="mb-2 font-body text-xs font-bold text-ink">Brand</p>
                  <div className="flex flex-wrap gap-2">
                    {availableBrands.map((b) => (
                      <button
                        key={b}
                        onClick={() => toggleBrand(b)}
                        className={`rounded-full border px-3 py-1.5 font-body text-xs ${
                          selectedBrands.includes(b) ? "border-pink bg-pink/10 text-pink" : "border-border text-ink"
                        }`}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="mb-5">
                <p className="mb-2 font-body text-xs font-bold text-ink">Price</p>
                <div className="flex flex-wrap gap-2">
                  {PRICE_BUCKETS.map((b) => (
                    <button
                      key={b.id}
                      onClick={() => setPriceBucket(priceBucket === b.id ? null : b.id)}
                      className={`rounded-full border px-3 py-1.5 font-body text-xs ${
                        priceBucket === b.id ? "border-pink bg-pink/10 text-pink" : "border-border text-ink"
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mb-5">
                <p className="mb-2 font-body text-xs font-bold text-ink">Rating</p>
                <div className="flex flex-wrap gap-2">
                  {RATING_OPTIONS.map((r) => (
                    <button
                      key={r.value}
                      onClick={() => setMinRating(minRating === r.value ? null : r.value)}
                      className={`rounded-full border px-3 py-1.5 font-body text-xs ${
                        minRating === r.value ? "border-pink bg-pink/10 text-pink" : "border-border text-ink"
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 font-body text-sm font-semibold text-ink">
                <input
                  type="checkbox"
                  checked={inStockOnly}
                  onChange={(e) => setInStockOnly(e.target.checked)}
                  className="h-4 w-4 accent-pink"
                />
                In stock only
              </label>
            </div>

            <div className="border-t border-border p-4">
              <button
                onClick={() => setMobileFilterOpen(false)}
                className="w-full rounded-card bg-pink py-3 font-body text-sm font-semibold text-white"
              >
                Show {total} results
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
