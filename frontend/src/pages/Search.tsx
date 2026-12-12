import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertCircle, RotateCcw, SearchX } from "lucide-react";
import SEO from "../components/SEO";
import ProductCard from "../components/ProductCard";
import ProductCardSkeleton from "../components/ProductCardSkeleton";
import { searchProducts } from "../lib/api";
import { Product } from "../lib/types";
import { SITE_URL } from "../lib/siteUrl";

// GET /products/search takes no page param; limit is capped at 100 server-side.
// So this page shows one capped list (no "Load more") and says so when the
// backend reports more matches than it returned.
const RESULT_LIMIT = 100;

const BROWSE_LINKS = [
  { label: "Vegetables", href: "/category/vegetables" },
  { label: "Fruits", href: "/category/fruits" },
  { label: "Groceries", href: "/category/groceries" },
  { label: "Snacks", href: "/category/snacks" },
];

type Status = "loading" | "success" | "error";

export default function Search() {
  const [searchParams] = useSearchParams();
  // Trimmed once here; an empty or whitespace-only q never reaches the API.
  const q = (searchParams.get("q") ?? "").trim();

  const [status, setStatus] = useState<Status>("loading");
  const [items, setItems] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!q) return;
    let cancelled = false;
    setStatus("loading");
    searchProducts(q, RESULT_LIMIT)
      .then((data) => {
        if (cancelled) return;
        setItems((data.items || []) as Product[]);
        setTotal(data.total ?? data.items?.length ?? 0);
        setStatus("success");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [q, attempt]);

  // Focus moves to the results heading whenever a new query lands (including
  // after a submit from the header), so screen readers announce the outcome
  // and keyboard users start at the results instead of the page top.
  useEffect(() => {
    headingRef.current?.focus();
  }, [q]);

  const title = q ? `Search: ${q} · JP's Best in Town` : "Search · JP's Best in Town";

  let heading: string;
  if (!q) heading = "Search";
  else if (status === "success") heading = `${total} ${total === 1 ? "result" : "results"} for '${q}'`;
  else if (status === "loading") heading = `Searching for '${q}'…`;
  else heading = `Search for '${q}'`;

  return (
    <div className="px-4 py-5 md:px-6 md:py-8">
      <SEO noindex title={title} url={`${SITE_URL}/search`} />

      <div className="mx-auto max-w-7xl">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="font-display text-xl font-extrabold leading-tight text-brand-ink focus:outline-none md:text-2xl"
        >
          {heading}
        </h1>

        {status === "success" && q && items.length > 0 && total > items.length && (
          <p className="mt-1 font-body text-sm text-muted">Showing the first {items.length} matches.</p>
        )}

        {!q && (
          <EmptyPanel
            icon={<SearchX size={56} className="text-gray-300" aria-hidden="true" />}
            message="Type a product name in the search bar to find fresh picks."
          />
        )}

        {q && status === "loading" && (
          <ul
            aria-busy="true"
            aria-label="Loading results"
            className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
          >
            {Array.from({ length: 8 }).map((_, i) => (
              <li key={i}>
                <ProductCardSkeleton compact={false} />
              </li>
            ))}
          </ul>
        )}

        {q && status === "error" && (
          <div role="alert" className="mt-8 flex flex-col items-center rounded-xl border border-brand-line bg-white px-6 py-12 text-center">
            <AlertCircle size={48} className="text-brand-green" aria-hidden="true" />
            <p className="mt-4 font-body text-base font-semibold text-brand-ink">We couldn&apos;t load these results.</p>
            <p className="mt-1 font-body text-sm text-muted">Check your connection and try again.</p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="mt-5 inline-flex items-center gap-2 rounded-full bg-brand-green px-5 py-2.5 font-body text-sm font-semibold text-white"
            >
              <RotateCcw size={14} aria-hidden="true" />
              Try again
            </button>
          </div>
        )}

        {q && status === "success" && items.length === 0 && (
          <EmptyPanel
            icon={<SearchX size={56} className="text-gray-300" aria-hidden="true" />}
            message={`No products match '${q}'.`}
            hint="Try a shorter word, or browse a category."
          >
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {BROWSE_LINKS.map((link) => (
                <Link
                  key={link.href}
                  to={link.href}
                  className="rounded-full border border-brand-line bg-white px-4 py-2 font-body text-sm font-semibold text-brand-ink hover:border-brand-green hover:text-brand-green"
                >
                  {link.label}
                </Link>
              ))}
              <Link
                to="/shop"
                className="rounded-full bg-brand-green px-4 py-2 font-body text-sm font-semibold text-white"
              >
                Browse all categories
              </Link>
            </div>
          </EmptyPanel>
        )}

        {q && status === "success" && items.length > 0 && (
          <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {items.map((p) => (
              <li key={p.id} className="flex">
                <ProductCard product={p} compact={false} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function EmptyPanel({
  icon,
  message,
  hint,
  children,
}: {
  icon: ReactNode;
  message: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="mt-8 flex flex-col items-center rounded-xl border border-brand-line bg-white px-6 py-12 text-center">
      {icon}
      <p className="mt-4 font-body text-base font-semibold text-brand-ink">{message}</p>
      {hint && <p className="mt-1 font-body text-sm text-muted">{hint}</p>}
      {children ?? (
        <Link
          to="/shop"
          className="mt-5 rounded-full bg-brand-green px-5 py-2.5 font-body text-sm font-semibold text-white"
        >
          Browse categories
        </Link>
      )}
    </div>
  );
}
