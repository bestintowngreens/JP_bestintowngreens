import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { ComboCard, ComboView } from "./ComboCard";

// Rotates the order once a day, so every pack gets the first spot over time.
// Same order all day for every visitor, so the page doesn't jump on refresh.
export function rotateForToday<T>(items: T[], now: Date = new Date()): T[] {
  if (items.length <= 1) return items;
  const start = new Date(now.getFullYear(), 0, 0).getTime();
  const day = Math.floor((now.getTime() - start) / 86400000);
  const offset = day % items.length;
  return [...items.slice(offset), ...items.slice(0, offset)];
}

export default function ComboRail() {
  const [items, setItems] = useState<ComboView[] | null>(null);

  useEffect(() => {
    api
      .get<{ items: ComboView[] }>("/combos")
      .then((r) => setItems(r.data.items))
      .catch(() => setItems([]));
  }, []);

  const ordered = useMemo(() => (items ? rotateForToday(items) : []), [items]);

  if (!items || items.length === 0) return null;

  return (
    <section className="mt-6">
      <div className="mb-3 flex items-end justify-between gap-3 px-4 md:px-8">
        <div>
          <h2 className="font-body text-xl font-extrabold text-gray-900">Combo packs</h2>
          <p className="text-xs text-gray-500">Mixed to a set price. Tap to see what's inside.</p>
        </div>
        <Link to="/combos" className="shrink-0 text-sm font-semibold text-brand-green hover:underline">
          See all
        </Link>
      </div>
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth px-4 pb-3 md:gap-4 md:px-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {ordered.map((c) => (
          <div key={c.id} className="w-[44vw] max-w-[220px] shrink-0 snap-start sm:w-[36vw] md:w-56">
            <ComboCard combo={c} to={`/combo/${c.id}`} addable />
          </div>
        ))}
      </div>
    </section>
  );
}
