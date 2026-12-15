import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { ComboCard, ComboView } from "./ComboCard";

export default function ComboRail() {
  const [items, setItems] = useState<ComboView[] | null>(null);

  useEffect(() => {
    api
      .get<{ items: ComboView[] }>("/combos")
      .then((r) => setItems(r.data.items))
      .catch(() => setItems([]));
  }, []);

  if (!items || items.length === 0) return null;

  return (
    <section className="mt-6">
      <div className="mb-3 flex items-baseline justify-between px-4 md:px-8">
        <h2 className="font-body text-xl font-extrabold text-gray-900">Combo packs</h2>
        <span className="text-xs text-gray-500">Pick a pack, see what's inside</span>
      </div>
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 md:gap-4 md:px-8">
        {items.map((c) => (
          <div key={c.id} className="w-44 shrink-0 snap-start md:w-56">
            <ComboCard combo={c} to={`/combo/${c.id}`} />
          </div>
        ))}
      </div>
    </section>
  );
}
