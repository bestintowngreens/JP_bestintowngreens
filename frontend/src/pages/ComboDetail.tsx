import { useEffect, useState } from "react";
import { Truck } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { ComboView, useCountUp } from "../components/ComboCard";
import ComboReviews from "../components/ComboReviews";
import { useCart } from "../hooks/useCart";
import { packDeliveryLabel, PACK_CUTOFF_NOTE } from "../lib/packs";

const MAX_QTY = 10;

export default function ComboDetail() {
  const { id } = useParams<{ id: string }>();
  const [combo, setCombo] = useState<ComboView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");
  const [qty, setQty] = useState(1);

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
      await addPack(combo.id, qty);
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

  const paid = combo.items.filter((i) => !i.is_free);
  const free = combo.items.filter((i) => i.is_free);
  const saves = Math.max(0, combo.individual_total - combo.price);
  const discountPct = combo.individual_total > 0 ? Math.round((saves / combo.individual_total) * 100) : 0;
  const totalGrams = combo.items.reduce((sum, i) => sum + (i.grams ?? 0), 0);
  const weight = totalGrams >= 1000 ? `${(totalGrams / 1000).toFixed(1).replace(/\.0$/, "")} kg` : `${totalGrams} g`;
  const lineTotal = Math.round(combo.price * qty);
  const buttonLabel = adding ? "Adding…" : added ? "Added to bag" : `Add pack · ₹${lineTotal}`;

  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-16 pt-3 md:px-8 md:pt-6">
      <Link to="/" className="text-sm text-gray-600">
        ← Back
      </Link>

      {/* One product card: picture and buying panel. Stacked on phones, side by side on desktop. */}
      <div className="mt-3 overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-gray-200 md:grid md:grid-cols-2 md:items-stretch">
        <div className="relative flex items-center justify-center bg-green-50 md:sticky md:top-24 md:self-start">
          {saves > 0 && (
            <span className="absolute left-3 top-3 z-10 rounded-full bg-green-800 px-3 py-1 font-body text-xs font-semibold text-white">
              Save ₹{Math.round(saves)}
            </span>
          )}
          {combo.image_url ? (
            // Fit logic: width fills the column, height follows the photo's own proportions,
            // and never exceeds 70% of the screen. Nothing is cropped; the photo's white edge blends into the panel.
            <img
              src={combo.image_url}
              alt={combo.name}
              decoding="async"
              className="block h-auto max-h-[70vh] w-full object-contain p-4 mix-blend-multiply"
            />
          ) : (
            <div className="flex aspect-square w-full items-center justify-center p-8 text-center font-body text-2xl font-extrabold text-green-900">
              {combo.name}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-4 p-5 md:p-7">
          <div>
            <h1 className="font-body text-xl font-semibold leading-snug text-gray-900 md:text-2xl">{combo.name}</h1>
            <p className="mt-1 text-sm text-gray-600">
              {combo.items.length} items · about {weight} · Pack
            </p>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <span className="font-body text-3xl font-semibold tabular-nums text-gray-900">₹{Math.round(price)}</span>
              {saves > 0 && <span className="text-sm text-gray-400 line-through">₹{Math.round(combo.individual_total)}</span>}
            </div>
            {discountPct > 0 && (
              <span className="rounded-full bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-800">{discountPct}% off</span>
            )}
          </div>

          <div className="flex items-stretch gap-3">
            <div className="flex items-center overflow-hidden rounded-xl border border-gray-300">
              <button
                type="button"
                aria-label="Decrease quantity"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                disabled={qty <= 1}
                className="h-full px-4 text-lg text-gray-800 transition hover:bg-gray-50 disabled:opacity-40"
              >
                −
              </button>
              <span className="min-w-[2rem] text-center font-body text-base font-semibold tabular-nums text-gray-900">{qty}</span>
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() => setQty((q) => Math.min(MAX_QTY, q + 1))}
                disabled={qty >= MAX_QTY}
                className="h-full px-4 text-lg text-gray-800 transition hover:bg-gray-50 disabled:opacity-40"
              >
                +
              </button>
            </div>
            <button
              type="button"
              onClick={addToBag}
              disabled={adding}
              className="flex-1 rounded-xl bg-green-700 py-3.5 font-body text-base font-semibold text-white transition hover:bg-green-800 disabled:opacity-60"
            >
              {buttonLabel}
            </button>
          </div>

          <div className="flex items-center gap-3 rounded-xl bg-green-50 p-4">
            <Truck size={28} className="shrink-0 text-green-700" aria-hidden="true" />
            <div>
              <p className="font-body text-base font-semibold text-gray-900">{packDeliveryLabel()}</p>
              <p className="font-body text-xs text-gray-600">{PACK_CUTOFF_NOTE}</p>
            </div>
          </div>
          <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 font-body text-xs text-gray-600">
            <span>✓ Pay now</span>
            <span>✓ Picked fresh</span>
            <span>✓ Easy returns</span>
          </div>

          {free.length > 0 && (
            <div className="rounded-xl bg-green-50 p-4">
              <p className="font-body text-base font-semibold text-gray-900">
                {free.length} free {free.length === 1 ? "herb" : "herbs"} with this pack
              </p>
              <p className="mt-1 font-body text-sm text-green-800">
                {free.map((i) => i.title.split(" (")[0]).join(" · ")}
              </p>
            </div>
          )}

          <details className="group border-t border-gray-100 pt-4">
            <summary className="flex cursor-pointer list-none items-center justify-between font-body text-sm font-semibold text-gray-900 [&::-webkit-details-marker]:hidden">
              See what's inside
              <span className="text-xs font-normal text-gray-500">{paid.length} vegetables</span>
            </summary>
            <ul className="mt-3 divide-y divide-gray-100">
              {paid.map((i) => (
                <li key={i.title} className="flex justify-between gap-3 py-2.5 text-sm">
                  <span className="text-gray-800">{i.title}</span>
                  <span className="shrink-0 font-medium text-gray-700">{i.label}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-gray-500">Amounts are approximate and may vary slightly.</p>
          </details>
        </div>
      </div>

      <div className="mt-6 space-y-5">
        <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-gray-200 md:p-6">
          <h2 className="font-body text-lg font-semibold text-gray-900">About this pack</h2>
          <p className="mt-2 text-sm leading-relaxed text-gray-700">
            A mixed pack of fresh vegetables, put together to a set price. Items and amounts change with the season, so the
            contents may vary a little from the list above.
          </p>
        </section>

        <ComboReviews comboId={combo.id} />
      </div>
    </div>
  );
}
