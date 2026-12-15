import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

export interface ComboItemView {
  title: string;
  grams: number;
  is_free: boolean;
}

export interface ComboView {
  id: string;
  name: string;
  image_url?: string | null;
  price: number;
  individual_total: number;
  free_herb_value: number;
  discount_pct: number;
  free_herbs: boolean;
  saving: number;
  available: boolean;
  items: ComboItemView[];
}

const rupee = (n: number) => `₹${Math.round(n)}`;

// Quantities are shown as approximate amounts, rounded to the nearest 50 g.
export function approxGrams(g: number) {
  if (g >= 1000) {
    const kg = Math.round(g / 100) / 10;
    return `about ${kg % 1 === 0 ? kg.toFixed(0) : kg.toFixed(1)} kg`;
  }
  return `about ${Math.round(g / 50) * 50} g`;
}

// Counts the price up from zero once. Skipped when the phone asks for reduced motion.
export function useCountUp(target: number, ms = 900) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setValue(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      setValue(target * (1 - Math.pow(1 - t, 3)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return value;
}

export function perkText(c: ComboView) {
  if (c.free_herbs) return "Free curry leaves and coriander";
  if (c.discount_pct > 0) return `${c.discount_pct}% below individual prices`;
  return null;
}

export function ComboCard({ combo, to }: { combo: ComboView; to?: string }) {
  const price = useCountUp(combo.price);
  const perk = perkText(combo);
  const totalGrams = combo.items.reduce((sum, i) => sum + i.grams, 0);
  const weight = totalGrams >= 1000 ? `${(totalGrams / 1000).toFixed(1).replace(/\.0$/, "")} kg` : `${totalGrams} g`;
  const body = (
    <article className="flex h-full flex-col rounded-2xl bg-white shadow-sm ring-1 ring-gray-200 transition hover:shadow-md">
      <div className="relative">
      <div className="aspect-[4/3] w-full overflow-hidden rounded-t-2xl bg-gradient-to-br from-brand-green to-brand-ink">
        {combo.image_url ? (
          <img src={combo.image_url} alt={combo.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center p-4 text-center font-body text-lg font-extrabold text-white">
            {combo.name}
          </div>
        )}
      </div>
        {perk && (
          <span className="absolute -bottom-3 left-3 z-10 rounded-full bg-yellow-300 px-3 py-1 text-[11px] font-extrabold text-green-900 shadow-md ring-2 ring-white">
            {perk}
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 px-3 pb-3 pt-5">
        <h3 className="line-clamp-1 font-body text-base font-bold text-gray-900">{combo.name}</h3>
        <p className="text-xs text-gray-600">
          {combo.items.length} items · about {weight}
        </p>
        <div className="mt-auto flex items-baseline gap-2 pt-1">
          <span className="font-body text-xl font-extrabold tabular-nums text-brand-green">{rupee(price)}</span>
          {combo.individual_total > combo.price && (
            <span className="text-xs text-gray-500 line-through">{rupee(combo.individual_total)}</span>
          )}
        </div>
      </div>
    </article>
  );
  return to ? (
    <Link to={to} className="block h-full">
      {body}
    </Link>
  ) : (
    body
  );
}
