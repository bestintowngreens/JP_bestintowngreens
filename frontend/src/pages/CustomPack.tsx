import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useCart } from "../hooks/useCart";

interface CatalogItem {
  id: string;
  title: string;
  image_url: string | null;
  sale_price: string;
  pack_label: string;
  kind: "weight" | "unit";
  pack_grams: number | null;
  stock: number;
}

interface Sel {
  mode: "tier" | "grams" | "units";
  grams: string;
  units: number;
}

interface QuoteLine {
  product_id: string;
  title: string;
  mode: string;
  grams: number | null;
  units: number | null;
  price: string;
}

interface Quote {
  lines: QuoteLine[];
  total: string;
  minimum: string;
  qualifies: boolean;
  shortfall: string;
  suggestion: { message: string } | null;
  suggestions: { product_id: string; title: string; image_url: string | null; tier_price: number }[];
}

const TIERS = [30, 40] as const;
const MIN = 300;

function money(v: string | number) {
  const n = Number(v);
  return `₹${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

// Build your own pack. Each weight item costs the tier price, or the grams the customer types.
// Bunches and pieces are whole units at their listed price. A pack needs ₹300 or more.
export default function CustomPack() {
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [tier, setTier] = useState<(typeof TIERS)[number]>(30);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState<Record<string, Sel>>({});
  const [quote, setQuote] = useState<Quote | null>(null);
  const [note, setNote] = useState("");
  const [review, setReview] = useState(false);
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const { addPack } = useCart();

  useEffect(() => {
    api
      .get<{ items: CatalogItem[] }>("/custom-pack/catalog")
      .then((r) => setCatalog(r.data.items))
      .catch(() => setNote("We couldn't load items. Please refresh."))
      .finally(() => setLoading(false));
  }, []);

  const byId = useMemo(() => new Map(catalog.map((c) => [c.id, c])), [catalog]);
  const picked = Object.keys(sel);
  const shown = catalog.filter((c) => c.title.toLowerCase().includes(query.trim().toLowerCase()));

  const addItem = (c: CatalogItem) =>
    setSel((s) => ({ ...s, [c.id]: { mode: c.kind === "weight" ? "tier" : "units", grams: "", units: 1 } }));
  const removeItem = (id: string) =>
    setSel((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });
  const patch = (id: string, change: Partial<Sel>) => setSel((s) => ({ ...s, [id]: { ...s[id], ...change } }));

  // Quote the pack on the server whenever the selection or the tier changes.
  useEffect(() => {
    if (picked.length === 0) {
      setQuote(null);
      setNote("");
      return;
    }
    const selections = picked.map((id) => {
      const item = byId.get(id);
      const s = sel[id];
      if (item?.kind === "weight") {
        return s.mode === "tier" ? { product_id: id, mode: "tier" } : { product_id: id, mode: "grams", grams: Number(s.grams) || 0 };
      }
      return { product_id: id, mode: "units", units: s.units };
    });
    if (selections.some((x: any) => x.mode === "grams" && !x.grams)) {
      setQuote(null);
      setNote("Type the grams for your weighed items to see the price.");
      return;
    }
    const t = setTimeout(() => {
      api
        .post<Quote>("/custom-pack/quote", { tier_price: tier, selections })
        .then((r) => {
          setQuote(r.data);
          setNote("");
        })
        .catch((err) => {
          setQuote(null);
          const detail = err?.response?.data?.detail;
          setNote(typeof detail === "string" ? detail : "We couldn't price your pack. Please check your items.");
        });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, tier, byId]);

  const total = Number(quote?.total ?? 0);
  const progress = Math.min(100, (total / MIN) * 100);
  const qualifies = !!quote?.qualifies;

  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-44 pt-4 md:px-8 md:pb-16">
      <Link to="/combos" className="text-sm text-gray-600">
        ← Back
      </Link>

      {/* Hero: the promise in one glance */}
      <section className="mt-3 overflow-hidden rounded-3xl bg-[#0d3b1a] p-5 text-white md:p-8">
        <p className="font-body text-xs font-semibold uppercase tracking-[0.18em] text-yellow-300">Build your own pack</p>
        <h1 className="mt-2 font-body text-2xl font-extrabold leading-tight md:text-4xl">Pick what you like. We pack it.</h1>
        <p className="mt-2 max-w-xl text-sm text-white/80">
          Choose a price per item. Each weighed item costs that price, and we adjust the grams to match. Bunches and pieces
          stay whole at their own price. Your pack needs ₹{MIN} or more. There's no upper limit.
        </p>

        <div className="mt-5 grid max-w-md grid-cols-2 gap-3">
          {TIERS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTier(t)}
              aria-pressed={tier === t}
              className={`rounded-2xl px-4 py-3 text-left transition ${
                tier === t ? "bg-yellow-300 text-green-950" : "bg-white/10 text-white hover:bg-white/15"
              }`}
            >
              <span className="block font-body text-2xl font-extrabold">₹{t}</span>
              <span className="block text-xs font-semibold opacity-80">per weighed item</span>
            </button>
          ))}
        </div>
      </section>

      <div className="mt-6 grid gap-6 md:grid-cols-[1fr_340px] md:items-start">
        {/* Catalogue */}
        <section>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search vegetables"
            className="w-full rounded-full border border-gray-200 bg-white px-5 py-3 font-body text-sm shadow-sm outline-none focus:ring-2 focus:ring-green-700"
          />
          {loading ? (
            <p className="mt-6 text-sm text-gray-500">Loading items…</p>
          ) : (
            <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {shown.map((c) => {
                const added = !!sel[c.id];
                return (
                  <li key={c.id} className="flex flex-col overflow-hidden rounded-2xl bg-white p-2.5 shadow-sm ring-1 ring-gray-100">
                    <div className="flex aspect-square items-center justify-center rounded-xl bg-[#f6f1de]">
                      {c.image_url ? (
                        <img src={c.image_url} alt={c.title} loading="lazy" className="h-full w-full object-contain p-2 mix-blend-multiply" />
                      ) : null}
                    </div>
                    <p className="mt-2 line-clamp-2 font-body text-sm font-bold leading-tight text-gray-900">{c.title}</p>
                    <p className="text-xs text-gray-500">
                      {c.pack_label} · {money(c.sale_price)}
                    </p>
                    <button
                      type="button"
                      onClick={() => (added ? removeItem(c.id) : addItem(c))}
                      className={`mt-2 rounded-xl py-2 font-body text-sm font-bold transition ${
                        added ? "bg-green-50 text-green-800" : "bg-green-700 text-white hover:bg-green-800"
                      }`}
                    >
                      {added ? "Added ✓" : "Add"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Your pack */}
        <aside className="space-y-3">
          <div className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
            <h2 className="font-body text-base font-bold text-gray-900">Your pack ({picked.length})</h2>
            {picked.length === 0 && (
              <p className="mt-2 text-sm text-gray-500">Tap Add on any item to start. Items appear here.</p>
            )}
            <ul className="mt-3 space-y-3">
              {picked.map((id) => {
                const c = byId.get(id);
                const s = sel[id];
                if (!c) return null;
                const line = quote?.lines.find((l) => l.product_id === id);
                return (
                  <li key={id} className="rounded-2xl bg-[#f6f1de]/60 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-body text-sm font-bold text-gray-900">{c.title}</p>
                      <button type="button" onClick={() => removeItem(id)} className="text-xs font-semibold text-gray-500 hover:text-red-700">
                        Remove
                      </button>
                    </div>
                    {c.kind === "weight" ? (
                      <div className="mt-2 space-y-2">
                        <div className="grid grid-cols-2 gap-1 rounded-full bg-white p-1 text-xs font-bold">
                          <button
                            type="button"
                            onClick={() => patch(id, { mode: "tier" })}
                            className={`rounded-full py-1.5 ${s.mode === "tier" ? "bg-green-700 text-white" : "text-gray-700"}`}
                          >
                            ₹{tier} price
                          </button>
                          <button
                            type="button"
                            onClick={() => patch(id, { mode: "grams" })}
                            className={`rounded-full py-1.5 ${s.mode === "grams" ? "bg-green-700 text-white" : "text-gray-700"}`}
                          >
                            Choose grams
                          </button>
                        </div>
                        {s.mode === "grams" && (
                          <input
                            inputMode="numeric"
                            value={s.grams}
                            onChange={(e) => patch(id, { grams: e.target.value.replace(/\D/g, "") })}
                            placeholder="Grams, e.g. 215"
                            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
                          />
                        )}
                      </div>
                    ) : (
                      <div className="mt-2 flex items-center justify-between rounded-full bg-white px-2 py-1">
                        <button type="button" onClick={() => patch(id, { units: Math.max(1, s.units - 1) })} className="h-8 w-8 rounded-full text-lg text-gray-700 hover:bg-gray-100" aria-label="Fewer">
                          −
                        </button>
                        <span className="font-body text-sm font-bold">{s.units}</span>
                        <button type="button" onClick={() => patch(id, { units: Math.min(999, s.units + 1) })} className="h-8 w-8 rounded-full text-lg text-gray-700 hover:bg-gray-100" aria-label="More">
                          +
                        </button>
                      </div>
                    )}
                    {line && (
                      <p className="mt-2 text-right text-xs font-semibold text-green-800">
                        {line.grams ? `${line.grams} g` : `${line.units} × ${c.pack_label}`} · {money(line.price)}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          {quote && !quote.qualifies && quote.suggestions.length > 0 && (
            <div className="rounded-3xl bg-yellow-50 p-4 ring-1 ring-yellow-200">
              <p className="font-body text-sm font-extrabold text-gray-900">Add more to reach ₹{MIN}</p>
              <p className="mt-0.5 text-xs text-gray-700">{quote.suggestion?.message}</p>
              <ul className="mt-3 space-y-2">
                {quote.suggestions.map((s) => (
                  <li key={s.product_id} className="flex items-center gap-3 rounded-2xl bg-white p-2">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#f6f1de]">
                      {s.image_url ? <img src={s.image_url} alt="" className="h-full w-full object-contain p-1 mix-blend-multiply" /> : null}
                    </div>
                    <span className="flex-1 truncate font-body text-sm font-bold text-gray-900">{s.title}</span>
                    <button
                      type="button"
                      disabled={!!sel[s.product_id]}
                      onClick={() => {
                        const c = byId.get(s.product_id);
                        if (c) addItem(c);
                      }}
                      className="shrink-0 rounded-xl bg-green-700 px-3 py-2 text-xs font-extrabold text-white disabled:bg-gray-200 disabled:text-gray-500"
                    >
                      {sel[s.product_id] ? "Added" : `Add ₹${s.tier_price}`}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {note && <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">{note}</p>}
        </aside>
      </div>

      {/* Sticky progress bar, always visible while building */}
      {picked.length > 0 && (
        <div className="fixed inset-x-0 bottom-16 z-30 border-t border-gray-200 bg-white/95 p-3 shadow-2xl backdrop-blur md:bottom-0">
          <div className="mx-auto flex max-w-[1100px] flex-col gap-2 md:flex-row md:items-center md:gap-6">
            <div className="flex-1">
              <div className="flex items-baseline justify-between">
                <span className="font-body text-sm font-bold text-gray-900">{money(total)} of ₹{MIN}</span>
                <span className="text-xs text-gray-600">
                  {qualifies ? "Ready to order" : quote ? `Add ${money(quote.shortfall)} to reach ₹${MIN}` : "Pricing…"}
                </span>
              </div>
              <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-gray-100">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${qualifies ? "bg-green-600" : "bg-yellow-400"}`}
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
            <button
              type="button"
              disabled={!qualifies}
              onClick={() => setReview(true)}
              className="rounded-2xl bg-green-700 px-6 py-3 font-body text-sm font-extrabold text-white transition disabled:bg-gray-300 disabled:text-gray-500"
            >
              Review pack
            </button>
          </div>
        </div>
      )}

      {/* Review */}
      {review && quote && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 md:items-center md:p-6" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-t-3xl bg-white p-5 shadow-2xl md:rounded-3xl md:p-6">
            <h2 className="font-body text-xl font-extrabold text-gray-900">Your pack</h2>
            <ul className="mt-4 divide-y divide-gray-100">
              {quote.lines.map((l) => (
                <li key={l.product_id} className="flex justify-between gap-3 py-2.5 text-sm">
                  <span className="text-gray-800">{l.title}</span>
                  <span className="shrink-0 font-semibold text-gray-900">
                    {l.grams ? `${l.grams} g` : `${l.units} ×`} · {money(l.price)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-between border-t border-gray-100 pt-3 font-body text-lg font-extrabold text-gray-900">
              <span>Total</span>
              <span>{money(quote.total)}</span>
            </div>
            <p className="mt-1 text-xs text-gray-500">Delivery and packing are added at checkout.</p>
            <button
              type="button"
              disabled={adding}
              onClick={async () => {
                setAdding(true);
                try {
                  const selections = picked.map((id) => {
                    const item = byId.get(id);
                    const s = sel[id];
                    if (item?.kind === "weight") {
                      return s.mode === "tier"
                        ? { product_id: id, mode: "tier" }
                        : { product_id: id, mode: "grams", grams: Number(s.grams) || 0 };
                    }
                    return { product_id: id, mode: "units", units: s.units };
                  });
                  const res = await api.post<{ combo_id: string }>("/custom-pack/create", { tier_price: tier, selections });
                  await addPack(res.data.combo_id, 1);
                  navigate("/cart");
                } catch (err: any) {
                  const detail = err?.response?.data?.detail;
                  setNote(typeof detail === "string" ? detail : "We couldn't add your pack. Please try again.");
                  setReview(false);
                } finally {
                  setAdding(false);
                }
              }}
              className="mt-5 w-full rounded-2xl bg-green-700 py-3 font-body text-sm font-extrabold text-white disabled:bg-gray-300"
            >
              {adding ? "Adding to bag…" : "Add to bag"}
            </button>
            <button type="button" onClick={() => setReview(false)} className="mt-2 w-full py-2 text-sm font-semibold text-gray-600">
              Keep building
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
