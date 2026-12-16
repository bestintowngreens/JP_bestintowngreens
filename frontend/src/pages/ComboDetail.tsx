import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { ComboView, approxGrams, perkText, useCountUp } from "../components/ComboCard";
import ComboReviews from "../components/ComboReviews";
import { useCart } from "../hooks/useCart";
import { packDeliveryLabel, PACK_CUTOFF_NOTE } from "../lib/packs";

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
  const { addPack } = useCart();
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const addToBag = async () => {
    if (!combo) return;
    setAdding(true);
    try {
      await addPack(combo.id);
      setAdded(true);
      setTimeout(() => setAdded(false), 2000);
    } catch {
      // The cart hook already shows the reason.
    } finally {
      setAdding(false);
    }
  };

  if (state === "loading") {
    return <div className="p-6 text-sm text-gray-600">Loading pack…</div>;
  }
  if (state === "missing" || !combo) {
    return (
      <div className="space-y-3 p-6">
        <p className="text-gray-800">This pack isn't available right now.</p>
        <Link to="/" className="text-sm font-semibold text-brand-green underline">
          Back to home
        </Link>
      </div>
    );
  }

  const perk = perkText(combo);
  const saves = combo.individual_total - combo.price;
  const totalGrams = combo.items.reduce((sum, i) => sum + i.grams, 0);
  const weight = totalGrams >= 1000 ? `${(totalGrams / 1000).toFixed(1).replace(/\.0$/, "")} kg` : `${totalGrams} g`;

  return (
    <div className="mx-auto max-w-[1800px] p-4 pb-28 md:px-8 md:py-6">
      <Link to="/" className="text-sm text-gray-600">
        ← Back
      </Link>

      <div className="mt-3 grid gap-6 md:grid-cols-2 md:items-start">
        {/* Picture: shown whole at its own proportions, never cropped. */}
        <div className="flex items-center justify-center overflow-hidden rounded-2xl bg-white ring-1 ring-gray-200 md:sticky md:top-6">
          {combo.image_url ? (
            <img
              src={combo.image_url}
              alt={combo.name}
              decoding="async"
              className="max-h-[70vh] w-full object-contain"
            />
          ) : (
            <div className="flex aspect-square w-full items-center justify-center bg-gradient-to-br from-brand-green to-brand-ink p-6 text-center font-body text-2xl font-extrabold text-white">
              {combo.name}
            </div>
          )}
        </div>

        {/* Details, laid out like a product page. */}
        <div className="space-y-5">
          <div>
            <h1 className="font-body text-2xl font-extrabold leading-tight text-gray-900 md:text-3xl">{combo.name}</h1>
            <p className="mt-1 text-sm text-gray-600">
              {combo.items.length} items · about {weight} · Pack
            </p>
          </div>

          <section className="rounded-2xl bg-gradient-to-br from-brand-green to-brand-ink p-5 text-white shadow-lg md:p-6">
            <p className="text-sm text-white/80">Pack price</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-3">
              <span className="font-body text-4xl font-extrabold tabular-nums text-white md:text-5xl">
                ₹{Math.round(price)}
              </span>
              {saves > 0 && <span className="text-base text-white/60 line-through">₹{Math.round(combo.individual_total)}</span>}
            </div>
            {saves > 0 && <p className="mt-2 text-sm font-semibold text-yellow-300">You save ₹{Math.round(saves)}</p>}
            {perk && (
              <span className="mt-3 inline-block rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white">
                {perk}
              </span>
            )}
          </section>

          <section className="rounded-2xl bg-white p-5 shadow-sm md:p-6">
            <h2 className="font-body text-lg font-bold text-gray-900">Ingredients</h2>
            <ul className="mt-3 divide-y divide-gray-100">
              {combo.items.map((i) => (
                <li key={i.title} className="flex justify-between gap-3 py-2.5 text-sm">
                  <span className="text-gray-800">{i.title}</span>
                  <span className="shrink-0 text-gray-600">
                    {i.is_free ? <b className="text-green-700">Free</b> : approxGrams(i.grams)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-gray-500">Amounts are approximate and may vary slightly.</p>
          </section>

          <section className="rounded-2xl bg-white p-5 shadow-sm md:p-6">
            <h2 className="font-body text-lg font-bold text-gray-900">Description</h2>
            <p className="mt-2 text-sm leading-relaxed text-gray-700">
              A mixed pack of fresh vegetables, put together to a set price. Items and amounts change with the season, so the
              contents may vary a little from the list above.
            </p>
          </section>

          <ComboReviews comboId={combo.id} />

          <div className="space-y-2">
            <button
              type="button"
              onClick={addToBag}
              disabled={adding}
              className="w-full rounded-xl bg-brand-green py-3.5 font-body text-base font-bold text-white transition hover:opacity-90 disabled:opacity-60"
            >
              {adding ? "Adding…" : added ? "Added to bag" : `Add pack · ₹${Math.round(combo.price)}`}
            </button>
            <p className="text-center text-sm font-semibold text-green-700">{packDeliveryLabel()}</p>
            <p className="text-center text-xs text-gray-500">{PACK_CUTOFF_NOTE}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
