import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { Category } from "../lib/types";

const DEFAULT_ACCENT = "#0C831F";
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

function safeAccent(color?: string): string {
  return color && HEX.test(color.trim()) ? color.trim() : DEFAULT_ACCENT;
}

/** #rgb / #rrggbb to rgba(), so a tile can be a light tint of the category colour. */
function tintOf(hex: string, alpha: number): string {
  let h = hex.replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

interface CategoryTileProps {
  category: Category;
  onNavigate?: () => void;
}

export function CategoryTile({ category, onNavigate }: CategoryTileProps) {
  const accent = safeAccent(category.accent_color);
  const [imageFailed, setImageFailed] = useState(false);
  // Uploaded image wins; otherwise use the bundled illustration for this category slug.
  const imageSrc = category.image_url || `/categories/${category.slug}.svg`;
  const showImage = !imageFailed;
  const tileStyle: CSSProperties = { backgroundColor: tintOf(accent, 0.14) };

  return (
    <Link
      to={`/category/${category.slug}`}
      onClick={onNavigate}
      className="group flex min-w-0 flex-col items-center text-center"
    >
      <span
        className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-2xl p-2 transition-transform duration-200 group-hover:-translate-y-0.5 group-focus-visible:ring-2 group-focus-visible:ring-brand-green"
        style={tileStyle}
      >
        {showImage ? (
          <img
            src={imageSrc}
            alt=""
            loading="lazy"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-contain"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-full w-full items-center justify-center rounded-xl font-display text-4xl font-extrabold text-white sm:text-5xl"
            style={{ backgroundColor: accent }}
          >
            {category.name.charAt(0).toUpperCase()}
          </span>
        )}
      </span>
      <span className="mt-2 w-full truncate font-body text-sm font-bold text-brand-ink">{category.name}</span>
      {category.tagline && (
        <span className="mt-0.5 min-h-[2.4em] w-full line-clamp-2 font-body text-[11px] leading-tight text-muted sm:text-xs">
          {category.tagline}
        </span>
      )}
    </Link>
  );
}

interface CategoryTileGridProps {
  categories: Category[];
  onNavigate?: () => void;
  /** Swipe sideways in one row instead of wrapping into a grid. Used on the home page. */
  horizontal?: boolean;
}

const SWIPE_ROW = "-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:mx-0 md:px-0";
const SWIPE_ITEM = "w-[30vw] max-w-[150px] shrink-0 snap-start sm:w-[140px] md:max-w-none";

/** 3 columns on phones, 5 from the sm breakpoint up. */
export default function CategoryTileGrid({ categories, onNavigate, horizontal = false }: CategoryTileGridProps) {
  if (horizontal) {
    return (
      <div className={SWIPE_ROW}>
        {categories.map((c) => (
          <div key={c.id} className={SWIPE_ITEM}>
            <CategoryTile category={c} onNavigate={onNavigate} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-5 sm:gap-x-5">
      {categories.map((c) => (
        <CategoryTile key={c.id} category={c} onNavigate={onNavigate} />
      ))}
    </div>
  );
}

export function CategoryTileGridSkeleton({ count = 5, horizontal = false }: { count?: number; horizontal?: boolean }) {
  if (horizontal) {
    return (
      <div className={SWIPE_ROW} aria-hidden="true">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className={`${SWIPE_ITEM} flex flex-col items-center`}>
            <div className="aspect-square w-full animate-pulse rounded-2xl bg-brand-page" />
            <div className="mt-2 h-3 w-16 animate-pulse rounded bg-brand-page" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-5 sm:gap-x-5" aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex flex-col items-center">
          <div className="aspect-square w-full animate-pulse rounded-2xl bg-brand-page" />
          <div className="mt-2 h-3 w-16 animate-pulse rounded bg-brand-page" />
        </div>
      ))}
    </div>
  );
}
