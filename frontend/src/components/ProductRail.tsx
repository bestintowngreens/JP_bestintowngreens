import { useRef } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Product } from "../lib/types";
import ProductCard from "./ProductCard";

interface ProductRailProps {
  title: string;
  tagline?: string;
  seeAllHref?: string;
  products: Product[];
}

/** One horizontal, snap-scrolling row of product tiles. Arrow buttons appear on desktop only. */
export default function ProductRail({ title, tagline, seeAllHref, products }: ProductRailProps) {
  const trackRef = useRef<HTMLDivElement>(null);

  const scrollTrack = (direction: 1 | -1) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: "smooth" });
  };

  return (
    <section aria-label={title} className="py-3">
      <div className="mb-3 flex items-end justify-between gap-3 px-4 md:px-6">
        <div className="min-w-0">
          <h2 className="font-body text-base font-bold text-brand-ink sm:text-lg">{title}</h2>
          {tagline && <p className="truncate font-body text-xs text-muted sm:text-sm">{tagline}</p>}
        </div>
        {seeAllHref && (
          <Link to={seeAllHref} className="shrink-0 font-body text-sm font-semibold text-brand-green hover:underline">
            See all
          </Link>
        )}
      </div>

      <div className="relative">
        <div
          ref={trackRef}
          className="scrollbar-hide flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth px-4 pb-2 md:px-6"
        >
          {products.map((product) => (
            <div key={product.id} className="shrink-0 snap-start">
              <ProductCard product={product} />
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={() => scrollTrack(-1)}
          aria-label={`Scroll ${title} left`}
          className="absolute left-2 top-1/2 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white text-brand-ink shadow-md ring-1 ring-brand-line transition-colors hover:bg-brand-yellow md:flex"
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => scrollTrack(1)}
          aria-label={`Scroll ${title} right`}
          className="absolute right-2 top-1/2 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white text-brand-ink shadow-md ring-1 ring-brand-line transition-colors hover:bg-brand-yellow md:flex"
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
