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
  const body = (
    <article className="flex h-full flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-brand-green to-brand-ink p-5 text-white shadow-lg">
      <h3 className="font-body text-xl font-extrabold text-white">{combo.name}</h3>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="font-body text-3xl font-extrabold tabular-nums text-white">{rupee(price)}</span>
        {combo.individual_total > combo.price && (
          <span className="text-sm text-white/60 line-through">{rupee(combo.individual_total)}</span>
        )}
      </div>
      {perk && (
        <span className="mt-2 w-fit rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold text-white">
          {perk}
        </span>
      )}
      <ul className="mt-4 space-y-1.5 text-sm text-white/90">
        {combo.items.map((i) => (
          <li key={i.title} className="flex justify-between gap-2">
            <span className="truncate">{i.title}</span>
            <span className="shrink-0 text-white/70">
              {i.is_free ? <b className="text-yellow-300">Free</b> : approxGrams(i.grams)}
            </span>
          </li>
        ))}
      </ul>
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

// A short, wide strip for rails. It reads like a mini banner.
export function ComboMiniBanner({ combo, to }: { combo: ComboView; to: string }) {
  const price = useCountUp(combo.price);
  const perk = perkText(combo);
  const saves = combo.individual_total - combo.price;
  return (
    <Link
      to={to}
      className="flex h-28 w-[80vw] max-w-[380px] shrink-0 snap-start items-center justify-between overflow-hidden rounded-2xl bg-gradient-to-br from-brand-green to-brand-ink p-4 text-white shadow-md transition hover:shadow-lg md:h-32 md:w-[380px]"
    >
      <div className="min-w-0">
        <p className="truncate font-body text-base font-extrabold md:text-lg">{combo.name}</p>
        <p className="mt-1 font-body text-2xl font-extrabold tabular-nums md:text-3xl">{rupee(price)}</p>
        {saves > 0 && <p className="text-xs font-semibold text-yellow-300">Save {rupee(saves)}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2 text-right">
        <span className="text-xs text-white/80">{combo.items.length} items</span>
        {perk && <span className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold">{perk}</span>}
      </div>
    </Link>
  );
}
