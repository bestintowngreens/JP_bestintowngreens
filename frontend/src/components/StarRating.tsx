import { Star } from "lucide-react";

/** Renders `rating` (e.g. 3.7) as filled/empty stars out of 5. Shared by
 * ProductCard and ProductReviews — previously ProductCard had its own
 * hardcoded "★★★★☆" literal text instead of using this, so every product
 * card on the site showed the same fixed 4-star glyph regardless of the
 * product's actual rating (a 2.1-rated product and a 4.9-rated product
 * looked visually identical — only the number next to it differed).
 *
 * Uses the theme's `gold` color (tailwind.config.js: "reserved only for
 * star ratings so it never competes with red") rather than a generic
 * Tailwind yellow, to match the one other place ratings show up
 * (Category.tsx's rating filter already uses text-gold).
 */
export default function StarRating({ rating, size = 14 }: { rating: number; size?: number }) {
  return (
    <div className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          size={size}
          className={n <= Math.round(rating) ? "fill-gold text-gold" : "text-ink/20"}
        />
      ))}
    </div>
  );
}
