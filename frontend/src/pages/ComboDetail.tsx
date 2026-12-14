import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { ComboView, approxGrams, perkText, useCountUp } from "../components/ComboCard";

export default function ComboDetail() {
  const { id } = useParams<{ id: string }>();
  const [combo, setCombo] = useState<ComboView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");

  useEffect(() => {
    if (!id) return;
    setState("loading");
    api
      .get<ComboView>(`/combos/${id}`)
      .then((r) => {
        setCombo(r.data);
        setState("ready");
      })
      .catch(() => setState("missing"));
  }, [id]);

  const price = useCountUp(combo?.price ?? 0, 1100);

  if (state === "loading") {
    return <div className="p-6 text-sm text-gray-600">Loading combo…</div>;
  }
  if (state === "missing" || !combo) {
    return (
      <div className="space-y-3 p-6">
        <p className="text-gray-800">This combo isn't available right now.</p>
        <Link to="/" className="text-sm font-semibold text-brand-green underline">
          Back to home
        </Link>
      </div>
    );
  }

  const perk = perkText(combo);
  const saves = combo.individual_total - combo.price;

  return (
    <div className="mx-auto max-w-xl space-y-5 p-4 pb-24">
      <Link to="/" className="text-sm text-gray-600">
        ← Back
      </Link>
      <h1 className="font-body text-2xl font-extrabold text-gray-900">{combo.name}</h1>

      <section className="rounded-2xl bg-white p-5 shadow-sm">
        <p className="text-sm text-gray-600">Combo price</p>
        <div className="mt-1 flex items-baseline gap-3">
          <span className="font-body text-4xl font-extrabold tabular-nums text-brand-green">₹{Math.round(price)}</span>
          {combo.individual_total > combo.price && (
            <span className="text-base text-gray-500 line-through">₹{Math.round(combo.individual_total)}</span>
          )}
        </div>
        {saves > 0 && <p className="mt-2 text-sm font-semibold text-green-800">You save ₹{Math.round(saves)}</p>}
        {perk && (
          <span className="mt-2 inline-block rounded-full bg-green-50 px-3 py-1 text-xs font-semibold text-green-800">
            {perk}
          </span>
        )}
      </section>

      <section className="rounded-2xl bg-white p-5 shadow-sm">
        <h2 className="font-body text-lg font-bold text-gray-900">What's inside</h2>
        <ul className="mt-3 divide-y divide-gray-100">
          {combo.items.map((i) => (
            <li key={i.title} className="flex justify-between gap-3 py-2 text-sm">
              <span className="text-gray-800">{i.title}</span>
              <span className="shrink-0 text-gray-600">
                {i.is_free ? <b className="text-green-700">Free</b> : approxGrams(i.grams)}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-gray-500">
          Amounts are approximate and may vary slightly.
        </p>
      </section>

      <button
        type="button"
        disabled
        className="w-full rounded-xl bg-gray-300 py-3 font-semibold text-gray-600"
      >
        Ordering combos opens soon
      </button>
    </div>
  );
}
