// Filter model for the category page. The URL query string is the source of
// truth: parseFilters() reads it, filtersToParams() writes it, and
// toApiParams() builds the GET /api/products query. Only params the API
// accepts are ever sent.

export const SORT_OPTIONS = [
  { value: "relevance", label: "Relevance", short: "Relevance" },
  { value: "price_asc", label: "Price: low to high", short: "Price low to high" },
  { value: "price_desc", label: "Price: high to low", short: "Price high to low" },
  { value: "discount_desc", label: "Biggest discount", short: "Biggest discount" },
  { value: "newest", label: "Newest", short: "Newest" },
] as const;
export type SortValue = (typeof SORT_OPTIONS)[number]["value"];

export const DIETARY_OPTIONS = [
  { value: "veg", label: "Veg" },
  { value: "vegan", label: "Vegan" },
  { value: "non_veg", label: "Non-veg" },
  { value: "jain", label: "Jain" },
] as const;
export type DietaryValue = (typeof DIETARY_OPTIONS)[number]["value"];

export const DISCOUNT_OPTIONS = [10, 20, 30] as const;
export type DiscountValue = (typeof DISCOUNT_OPTIONS)[number];

export interface ProductFilters {
  sort: SortValue;
  dietary: DietaryValue | null;
  inStock: boolean;
  minDiscount: DiscountValue | null;
  minPrice: number | null;
  maxPrice: number | null;
}

export const DEFAULT_FILTERS: ProductFilters = {
  sort: "relevance",
  dietary: null,
  inStock: false,
  minDiscount: null,
  minPrice: null,
  maxPrice: null,
};

/** Query-string keys owned by the filter bar. Anything else in the URL is left alone. */
export const FILTER_PARAM_KEYS = ["sort", "dietary", "in_stock", "min_discount", "min_price", "max_price"] as const;

function parseNonNegative(raw: string | null): number | null {
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parseFilters(params: URLSearchParams): ProductFilters {
  const sortRaw = params.get("sort");
  const dietRaw = params.get("dietary");
  const discountRaw = params.get("min_discount");
  let minPrice = parseNonNegative(params.get("min_price"));
  let maxPrice = parseNonNegative(params.get("max_price"));
  // A hand-edited URL with min above max is ignored rather than sent to the API.
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    minPrice = null;
    maxPrice = null;
  }
  const discount = discountRaw === null ? NaN : Number(discountRaw);
  return {
    sort: SORT_OPTIONS.some((o) => o.value === sortRaw) ? (sortRaw as SortValue) : "relevance",
    dietary: DIETARY_OPTIONS.some((o) => o.value === dietRaw) ? (dietRaw as DietaryValue) : null,
    inStock: params.get("in_stock") === "1",
    minDiscount: (DISCOUNT_OPTIONS as readonly number[]).includes(discount) ? (discount as DiscountValue) : null,
    minPrice,
    maxPrice,
  };
}

/** Only non-default values are written, so the default view has a clean URL. */
export function filtersToParams(f: ProductFilters): Record<string, string> {
  const out: Record<string, string> = {};
  if (f.sort !== "relevance") out.sort = f.sort;
  if (f.dietary) out.dietary = f.dietary;
  if (f.inStock) out.in_stock = "1";
  if (f.minDiscount) out.min_discount = String(f.minDiscount);
  if (f.minPrice !== null) out.min_price = String(f.minPrice);
  if (f.maxPrice !== null) out.max_price = String(f.maxPrice);
  return out;
}

export function toApiParams(categorySlug: string, f: ProductFilters, limit: number, offset: number) {
  return {
    category: categorySlug,
    sort: f.sort,
    limit,
    offset,
    ...(f.dietary ? { dietary: f.dietary } : {}),
    ...(f.inStock ? { in_stock: 1 } : {}),
    ...(f.minDiscount ? { min_discount: f.minDiscount } : {}),
    ...(f.minPrice !== null ? { min_price: f.minPrice } : {}),
    ...(f.maxPrice !== null ? { max_price: f.maxPrice } : {}),
  };
}

/** Sort is a view option, not a filter, so it is not counted here. */
export function countActiveFilters(f: ProductFilters): number {
  let count = 0;
  if (f.dietary) count++;
  if (f.inStock) count++;
  if (f.minDiscount) count++;
  if (f.minPrice !== null || f.maxPrice !== null) count++;
  return count;
}

export function describePrice(f: ProductFilters): string | null {
  if (f.minPrice !== null && f.maxPrice !== null) return `₹${f.minPrice}–₹${f.maxPrice}`;
  if (f.minPrice !== null) return `Min ₹${f.minPrice}`;
  if (f.maxPrice !== null) return `Max ₹${f.maxPrice}`;
  return null;
}
