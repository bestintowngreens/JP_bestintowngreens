import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useCart } from "../hooks/useCart";
import { packDeliveryLabel } from "../lib/packs";

export interface ComboItemView {
  title: string;
  label: string;
  grams: number | null;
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
const MAX_QTY = 10;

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

// The ribbon shows the strongest real reason to buy: the saving, else free herbs, else the discount.
export function ribbonText(c: ComboView): string | null {
  if (c.saving > 0) return `Save ₹${Math.round(c.saving)}`;
  if (c.free_herbs) return "Free herbs";
  if (c.discount_pct > 0) return `${c.discount_pct}% off`;
  return null;
}

export function perkText(c: ComboView) {
  if (c.free_herbs) return "Free herbs";
  if (c.discount_pct > 0) return `${c.discount_pct}% below individual prices`;
  return null;
}

// Dark green card with a yellow add button. Used on the home page and the combos page.
export function ComboCard({ combo, to, addable = false }: { combo: ComboView; to?: string; addable?: boolean }) {
  const price = useCountUp(combo.price);
  const { addPack } = useCart();
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const [qty, setQty] = useState(1);

  const onAdd = async () => {
    setAdding(true);
    try {
      await addPack(combo.id, qty);
      setAdded(true);
      setTimeout(() => setAdded(false), 2000);
    } catch {
      // The cart hook already shows the reason.
    } finally {
      setAdding(false);
    }
  };

  const ribbon = ribbonText(combo);
  const totalGrams = combo.items.reduce((sum, i) => sum + (i.grams ?? 0), 0);
  const weight = totalGrams >= 1000 ? `${(totalGrams / 1000).toFixed(1).replace(/\.0$/, "")} kg` : `${totalGrams} g`;
  const hasSaving = combo.individual_total > combo.price;
  const lineTotal = Math.round(combo.price * qty);
  const buttonLabel = adding ? "Adding…" : added ? "Added" : `Add ₹${lineTotal}`;

  const inner = (
    <>
      {/* Photo on a light panel. The whole photo is fitted inside, never cropped. */}
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-[#f6f1de]">
        {combo.image_url ? (
          <img
            src={combo.image_url}
            alt={combo.name}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-contain p-2 mix-blend-multiply transition duration-300"
          />
        ) : (
          <div className="flex h-full items-center justify-center p-4 text-center font-body text-lg font-extrabold text-green-900">
            {combo.name}
          </div>
        )}

        {ribbon && (
          <span className="absolute left-2 top-2 max-w-[85%] truncate rounded-full bg-yellow-300 px-2.5 py-1 font-body text-[10px] font-extrabold uppercase tracking-wide text-green-950 shadow">
            {ribbon}
          </span>
        )}

        <span className="absolute bottom-2 right-2 rounded-full bg-[#0d3b1a]/80 px-2 py-0.5 text-[10px] font-semibold text-white">
          {combo.items.length} items
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-0.5 px-1 pb-2 pt-3">
        <h3 className="line-clamp-2 min-h-[2.5rem] font-body text-sm font-bold leading-tight text-white md:text-base">{combo.name}</h3>
        <p className="truncate text-xs text-white/70">about {weight}</p>
        <div className="mt-auto flex flex-wrap items-baseline gap-x-2 pt-2">
          <span className="font-body text-lg font-extrabold tabular-nums text-white md:text-xl">{rupee(price)}</span>
          {hasSaving && <span className="text-xs text-white/50 line-through">{rupee(combo.individual_total)}</span>}
        </div>
        {hasSaving && <p className="text-xs font-semibold text-yellow-300">You save {rupee(combo.individual_total - combo.price)}</p>}
      </div>
    </>
  );

  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-[20px] bg-[#0d3b1a] p-2.5 text-white shadow-md ring-1 ring-white/5 transition duration-300 hover:-translate-y-0.5 hover:shadow-xl">
      {to ? (
        <Link to={to} className="flex flex-1 flex-col">
          {inner}
        </Link>
      ) : (
        <div className="flex flex-1 flex-col">{inner}</div>
      )}

      {addable && (
        <div className="px-1 pb-1">
          <div className="flex items-stretch gap-2">
            <div className="flex items-center overflow-hidden rounded-xl border border-white/20">
              <button
                type="button"
                aria-label="Decrease quantity"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                disabled={qty <= 1 || adding}
                className="px-2.5 text-base text-white transition hover:bg-white/10 disabled:opacity-40"
              >
                −
              </button>
              <span className="min-w-[1.25rem] text-center font-body text-sm font-bold tabular-nums text-white">{qty}</span>
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() => setQty((q) => Math.min(MAX_QTY, q + 1))}
                disabled={qty >= MAX_QTY || adding}
                className="px-2.5 text-base text-white transition hover:bg-white/10 disabled:opacity-40"
              >
                +
              </button>
            </div>
            <button
              type="button"
              onClick={onAdd}
              disabled={adding}
              className="flex-1 whitespace-nowrap rounded-xl bg-yellow-300 py-2 font-body text-sm font-extrabold text-green-950 transition hover:bg-yellow-200 disabled:opacity-60"
            >
              {buttonLabel}
            </button>
          </div>
          <p className="mt-1.5 truncate text-center text-[10px] font-semibold text-white/70">{packDeliveryLabel()}</p>
        </div>
      )}
    </article>
  );
}
