import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { ComboCard, ComboView } from "../components/ComboCard";
import CustomComboTeaser from "../components/CustomComboTeaser";

// Every live combo pack on one page. Banners link here with /combos.
export default function Combos() {
  const [items, setItems] = useState<ComboView[] | null>(null);

  useEffect(() => {
    api
      .get<{ items: ComboView[] }>("/combos")
      .then((r) => setItems(r.data.items))
      .catch(() => setItems([]));
  }, []);

  return (
    <main className="px-4 py-6 md:px-8">
      <h1 className="font-body text-2xl font-extrabold text-gray-900">Combo packs</h1>
      <p className="mt-1 text-sm text-gray-500">Mixed to a set price. Tap to see what's inside.</p>

      <Link to="/build" className="mt-4 inline-flex rounded-full bg-yellow-300 px-4 py-2 font-body text-sm font-extrabold text-green-950">
        Build your own pack →
      </Link>

      <div className="mt-5">
        <CustomComboTeaser />
      </div>

      {items === null ? (
        <p className="mt-6 text-sm text-gray-500">Loading combo packs…</p>
      ) : items.length === 0 ? (
        <p className="mt-6 text-sm text-gray-500">No combo packs right now. Check back soon.</p>
      ) : (
        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
          {items.map((c) => (
            <ComboCard key={c.id} combo={c} to={`/combo/${c.id}`} addable />
          ))}
        </div>
      )}
    </main>
  );
}
