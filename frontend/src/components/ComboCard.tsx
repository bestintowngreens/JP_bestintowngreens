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

  const inner = (
    <>
      {/* Every card has the same 4:3 picture box. The whole photo is fitted inside it, never cropped. */}
      <div className={`relative aspect-[4/3] w-full overflow-hidden ${combo.image_url ? "bg-green-50" : "bg-gradient-to-br from-brand-green to-brand-ink"}`}>
        {combo.image_url ? (
          <img
            src={combo.image_url}
            alt={combo.name}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-contain p-2 mix-blend-multiply transition duration-300"
          />
        ) : (
          <div className="flex h-full items-center justify-center p-4 text-center font-body text-lg font-extrabold text-white">
            {combo.name}
          </div>
        )}

        {ribbon && (
          <span className="absolute left-0 top-3 max-w-[85%] truncate rounded-r-full bg-yellow-300 px-3 py-1 font-body text-[11px] font-extrabold uppercase tracking-wide text-green-900 shadow">
            {ribbon}
          </span>
        )}

        <span className="absolute bottom-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur">
          {combo.items.length} items
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-1 p-3">
        <h3 className="line-clamp-2 min-h-[2.5rem] font-body text-sm font-bold leading-tight text-gray-900 md:text-base">
          {combo.name}
        </h3>
        <p className="truncate text-xs text-gray-600">about {weight}</p>
        <div className="mt-auto flex flex-wrap items-baseline gap-x-2 pt-2">
          <span className="font-body text-lg font-extrabold tabular-nums text-brand-green md:text-xl">{rupee(price)}</span>
          {hasSaving && <span className="text-xs text-gray-500 line-through">{rupee(combo.individual_total)}</span>}
        </div>
        {hasSaving && (
          <p className="text-xs font-semibold text-green-700">You save {rupee(combo.individual_total - combo.price)}</p>
        )}
      </div>
    </>
  );

  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-gray-200 transition duration-300 hover:-translate-y-0.5 hover:shadow-lg">
      {to ? (
        <Link to={to} className="flex flex-1 flex-col">
          {inner}
        </Link>
      ) : (
        <div className="flex flex-1 flex-col">{inner}</div>
      )}
      {addable && (
        <div className="px-3 pb-3">
          <div className="flex items-stretch gap-2">
            <div className="flex items-center overflow-hidden rounded-lg border border-gray-300">
              <button
                type="button"
                aria-label="Decrease quantity"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                disabled={qty <= 1 || adding}
                className="px-2.5 text-base text-gray-800 transition hover:bg-gray-50 disabled:opacity-40"
              >
                −
              </button>
              <span className="min-w-[1.5rem] text-center font-body text-sm font-bold tabular-nums text-gray-900">{qty}</span>
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() => setQty((q) => Math.min(10, q + 1))}
                disabled={qty >= 10 || adding}
                className="px-2.5 text-base text-gray-800 transition hover:bg-gray-50 disabled:opacity-40"
              >
                +
              </button>
            </div>
            <button
              type="button"
              onClick={onAdd}
              disabled={adding}
              className="flex-1 rounded-lg bg-brand-green py-2 font-body text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-60"
            >
              {adding ? "Adding…" : added ? "Added to bag" : `Add pack · ₹${Math.round(price * qty)}`}
            </button>
          </div>
          <p className="mt-1 text-center text-[11px] font-semibold text-green-700">{packDeliveryLabel()}</p>
        </div>
      )}
    </article>
  );
}
