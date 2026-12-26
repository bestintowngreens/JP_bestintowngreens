import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Leaf, Minus, Plus, Search } from "lucide-react";
import { api } from "../lib/api";
import { useCart } from "../hooks/useCart";

/* ----------------------------- Types ----------------------------- */
interface CatalogItem {
  id: string;
  title: string;
  image_url: string | null;
  sale_price: string;
  pack_label: string;
  kind: "weight" | "unit";
  pack_grams: number | null;
  stock: number;
  group: string;
}
interface Sel {
  mode: "tier" | "grams" | "units";
  grams: string;
  units: number;
}
interface QuoteLine {
  product_id: string;
  title: string;
  grams: number | null;
  units: number | null;
  price: string;
}
interface Quote {
  lines: QuoteLine[];
  total: string;
  qualifies: boolean;
  shortfall: string;
  suggestion: { message: string } | null;
  suggestions: { product_id: string; title: string; image_url: string | null; tier_price: number }[];
}

/* ----------------------------- Constants ----------------------------- */
const MIN = 300;
const TIERS = [30, 40] as const;
const GROUPS = ["Popular", "Everyday Essentials", "Greens", "Roots", "Gourds", "All Vegetables"] as const;
const MAX_QTY = 999;

const money = (v: string | number) => {
  const n = Number(v);
  return `₹${Number.isInteger(n) ? n : n.toFixed(2)}`;
};

/* ----------------------------- Photo ----------------------------- */
// Round catalogue photo. A leaf stands in when there is no photo or it fails to load.
function Photo({ src, title, size }: { src: string | null; title: string; size: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#f6f8f3]" style={{ width: size, height: size }}>
      {src && !failed ? (
        <img
          src={src}
          alt={title}
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-[82%] w-[82%] object-contain mix-blend-multiply"
        />
      ) : (
        <Leaf size={Math.round(size * 0.42)} className="text-[#1f6b30]/55" aria-hidden="true" />
      )}
    </span>
  );
}

/* ----------------------------- Row ----------------------------- */
function VegRow({
  item,
  tier,
  sel,
  line,
  cap,
  onAdd,
  onRemove,
  onChange,
}: {
  item: CatalogItem;
  tier: number;
  sel: Sel | undefined;
  line: QuoteLine | undefined;
  cap: number;
  onAdd: () => void;
  onRemove: () => void;
  onChange: (change: Partial<Sel>) => void;
}) {
  const priceLabel = item.kind === "weight" ? `${money(tier)} each` : `${money(item.sale_price)} each`;
  const added = !!sel;

  return (
    <li className="flex flex-col gap-2 border-b border-[#eef2eb] px-4 py-3 last:border-b-0">
      <div className="flex items-center gap-3">
        <Photo src={item.image_url} title={item.title} size={48} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-body text-sm font-semibold text-[#14301a]">{item.title}</p>
          <p className="font-body text-xs text-[#6b7a66]">
            {line ? money(line.price) : priceLabel}
            {item.kind === "weight" && item.pack_label ? ` · ${item.pack_label}` : ""}
          </p>
        </div>

        {/* Not added yet */}
        {!added && (
          <button
            type="button"
            onClick={onAdd}
            aria-label={`Add ${item.title}`}
            className="rounded-full bg-[#1f6b30] px-4 py-2 font-body text-xs font-semibold text-white transition active:scale-95"
          >
            Add
          </button>
        )}

        {/* Weighed item already added: one portion, remove to undo */}
        {added && item.kind === "weight" && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${item.title}`}
            className="flex items-center gap-1.5 rounded-full bg-[#e6f2dc] px-3 py-2 font-body text-xs font-semibold text-[#1f6b30] transition active:scale-95"
          >
            <Check size={13} strokeWidth={3} /> Added
          </button>
        )}

        {/* Piece or bunch already added: stepper */}
        {added && item.kind === "unit" && sel && (
          <div className="flex items-center gap-2 rounded-full bg-[#f1f5ee] px-1.5 py-1">
            <button
              type="button"
              onClick={() => (sel.units <= 1 ? onRemove() : onChange({ units: sel.units - 1 }))}
              aria-label={`Fewer ${item.title}`}
              className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#1f6b30] transition active:scale-90"
            >
              <Minus size={14} />
            </button>
            <span className="min-w-[18px] text-center font-body text-sm font-bold text-[#14301a]">{sel.units}</span>
            <button
              type="button"
              disabled={sel.units >= cap}
              onClick={() => onChange({ units: Math.min(cap, sel.units + 1) })}
              aria-label={`More ${item.title}`}
              className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1f6b30] text-white transition active:scale-90 disabled:opacity-40"
            >
              <Plus size={14} />
            </button>
          </div>
        )}
      </div>

      {/* Weighed items: tier price by default, or the grams the customer types */}
      {added && item.kind === "weight" && sel && (
        <div className="flex items-center gap-2 pl-[60px]">
          <div role="group" aria-label={`Amount for ${item.title}`} className="grid grid-cols-2 gap-1 rounded-full bg-[#f1f5ee] p-0.5 font-body text-[11px] font-semibold">
            <button type="button" aria-pressed={sel.mode === "tier"} onClick={() => onChange({ mode: "tier" })} className={`rounded-full px-3 py-1 transition ${sel.mode === "tier" ? "bg-[#1f6b30] text-white" : "text-[#34492f]"}`}>
              {money(tier)} worth
            </button>
            <button type="button" aria-pressed={sel.mode === "grams"} onClick={() => onChange({ mode: "grams" })} className={`rounded-full px-3 py-1 transition ${sel.mode === "grams" ? "bg-[#1f6b30] text-white" : "text-[#34492f]"}`}>
              Grams
            </button>
          </div>
          {sel.mode === "grams" && (
            <input
              inputMode="numeric"
              aria-label={`Grams of ${item.title}`}
              value={sel.grams}
              onChange={(e) => onChange({ grams: e.target.value.replace(/\D/g, "") })}
              placeholder="g"
              className="w-20 rounded-xl border border-[#dfe7d9] bg-white px-3 py-1.5 font-body text-sm text-[#14301a] outline-none focus:border-[#1f6b30]"
            />
          )}
        </div>
      )}
    </li>
  );
}

/* ----------------------------- Main ----------------------------- */
export default function PackBasket() {
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [tier, setTier] = useState<(typeof TIERS)[number]>(30);
  const [group, setGroup] = useState<(typeof GROUPS)[number]>("Popular");
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState<Record<string, Sel>>({});
  const [quote, setQuote] = useState<Quote | null>(null);
  const [note, setNote] = useState("");
  const [pricing, setPricing] = useState(false);
  const [review, setReview] = useState(false);
  const [adding, setAdding] = useState(false);
  const [announce, setAnnounce] = useState("");
  const navigate = useNavigate();
  const { addPack } = useCart();

  /* catalogue */
  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadFailed(false);
    api
      .get<{ items: CatalogItem[] }>("/custom-pack/catalog")
      .then((r) => {
        if (live) setCatalog(r.data.items);
      })
      .catch(() => {
        if (live) setLoadFailed(true);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [reloadKey]);

  /* review: lock scroll, close on Escape */
  useEffect(() => {
    if (!review) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !adding) setReview(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [review, adding]);

  const byId = useMemo(() => new Map(catalog.map((c) => [c.id, c])), [catalog]);
  const picked = useMemo(() => Object.keys(sel).filter((id) => byId.has(id)), [sel, byId]);

  const visible = useMemo(() => {
    const base = group === "All Vegetables" ? catalog : catalog.filter((c) => c.group === group || group === "Popular");
    const q = query.trim().toLowerCase();
    return q ? base.filter((c) => c.title.toLowerCase().includes(q)) : base;
  }, [group, catalog, query]);

  const capFor = useCallback((c: CatalogItem) => Math.max(1, Math.min(MAX_QTY, Math.floor(c.stock))), []);

  const addItem = useCallback(
    (c: CatalogItem) => {
      setSel((s) => {
        if (s[c.id]) return s;
        return { ...s, [c.id]: { mode: "tier", grams: "", units: 1 } };
      });
      setAnnounce(`${c.title} added`);
    },
    [],
  );

  const removeItem = useCallback((id: string) => {
    setSel((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });
  }, []);

  const changeItem = useCallback((id: string, change: Partial<Sel>) => {
    setSel((s) => (s[id] ? { ...s, [id]: { ...s[id], ...change } } : s));
  }, []);

  const selectionsPayload = useCallback(
    () =>
      picked.map((id) => {
        const item = byId.get(id)!;
        const s = sel[id];
        if (item.kind === "weight") {
          return s.mode === "tier"
            ? { product_id: id, mode: "tier" }
            : { product_id: id, mode: "grams", grams: Number(s.grams) || 0 };
        }
        return { product_id: id, mode: "units", units: s.units };
      }),
    [picked, byId, sel],
  );

  /* quote: debounced; late responses are ignored */
  useEffect(() => {
    if (picked.length === 0) {
      setQuote(null);
      setNote("");
      setPricing(false);
      return;
    }
    const selections = selectionsPayload();
    if (selections.some((x: any) => x.mode === "grams" && !x.grams)) {
      setQuote(null);
      setNote("Enter the grams for your weighed items to see the price.");
      setPricing(false);
      return;
    }
    let live = true;
    setPricing(true);
    const t = window.setTimeout(() => {
      api
        .post<Quote>("/custom-pack/quote", { tier_price: tier, selections })
        .then((r) => {
          if (!live) return;
          setQuote(r.data);
          setNote("");
        })
        .catch((err) => {
          if (!live) return;
          setQuote(null);
          const detail = err?.response?.data?.detail;
          setNote(typeof detail === "string" ? detail : "We couldn't price your basket. Check your items.");
        })
        .finally(() => {
          if (live) setPricing(false);
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [selectionsPayload, tier]);

  const total = Number(quote?.total ?? 0);
  const qualifies = !!quote?.qualifies;
  const progress = Math.min(100, (total / MIN) * 100);

  const addToBag = async () => {
    setAdding(true);
    try {
      const res = await api.post<{ combo_id: string }>("/custom-pack/create", { tier_price: tier, selections: selectionsPayload() });
      await addPack(res.data.combo_id, 1);
      navigate("/cart");
    } catch (err: any) {
      if (err?.response?.status === 401) {
        navigate("/login", { state: { from: "/combos" } });
        return;
      }
      const detail = err?.response?.data?.detail;
      setNote(typeof detail === "string" ? detail : "We couldn't add your basket. Please try again.");
      setReview(false);
    } finally {
      setAdding(false);
    }
  };

  return (
    <section className="relative rounded-[24px] bg-white shadow-[0_10px_30px_rgba(20,40,20,0.10)] ring-1 ring-[#e6ece2]">
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      {/* Header and controls */}
      <div className="space-y-3 px-4 pb-3 pt-4">
        <div>
          <p className="font-body text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5a7a4a]">Build your basket</p>
          <h2 className="font-body text-lg font-bold text-[#14301a]">Pick what you need</h2>
        </div>

        <div role="group" aria-label="Price per item" className="grid grid-cols-2 gap-1 rounded-2xl bg-[#f1f5ee] p-1">
          {TIERS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTier(t)}
              aria-pressed={tier === t}
              className={`rounded-xl py-2 font-body text-xs font-semibold transition ${tier === t ? "bg-[#1f6b30] text-white" : "text-[#4a5e46]"}`}
            >
              {money(t)} each
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 rounded-full bg-[#f4f6f2] px-4 py-2.5">
          <Search size={15} className="text-[#7a8a76]" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search vegetables"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search vegetables"
            className="w-full bg-transparent font-body text-sm text-[#14301a] placeholder:text-[#7a8a76] outline-none"
          />
        </div>

        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {GROUPS.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGroup(g)}
              aria-pressed={group === g}
              className={`shrink-0 rounded-full px-3.5 py-1.5 font-body text-xs font-semibold transition ${
                group === g ? "bg-[#1f6b30] text-white" : "bg-[#f1f5ee] text-[#34492f]"
              }`}
            >
              {g}
            </button>
          ))}
        </div>
      </div>

      {/* List */}
      <div className="border-t border-[#eef2eb]">
        {loadFailed && (
          <div className="m-4 rounded-2xl bg-amber-50 p-4 font-body text-sm text-amber-900">
            We couldn't load vegetables.{" "}
            <button type="button" onClick={() => setReloadKey((k) => k + 1)} className="font-semibold underline">
              Try again
            </button>
          </div>
        )}
        {loading && <p className="px-4 py-6 font-body text-sm text-[#6b7a66]">Loading vegetables…</p>}
        {!loading && !loadFailed && visible.length === 0 && (
          <p className="px-4 py-8 text-center font-body text-sm text-[#6b7a66]">Nothing here yet. Try another tab or search.</p>
        )}
        {!loading && !loadFailed && visible.length > 0 && (
          <ul>
            {visible.map((c) => (
              <VegRow
                key={c.id}
                item={c}
                tier={tier}
                sel={sel[c.id]}
                line={quote?.lines.find((l) => l.product_id === c.id)}
                cap={capFor(c)}
                onAdd={() => addItem(c)}
                onRemove={() => removeItem(c.id)}
                onChange={(change) => changeItem(c.id, change)}
              />
            ))}
          </ul>
        )}
      </div>

      {/* Quick add when short */}
      {quote && !quote.qualifies && quote.suggestions.length > 0 && (
        <div className="border-t border-[#eef2eb] px-4 py-3">
          <p className="font-body text-xs font-semibold text-[#34492f]">Add to reach {money(MIN)}</p>
          <div className="mt-2 flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {quote.suggestions.map((s) => {
              const c = byId.get(s.product_id);
              return (
                <button
                  key={s.product_id}
                  type="button"
                  disabled={!c || !!sel[s.product_id]}
                  onClick={() => c && addItem(c)}
                  className="shrink-0 rounded-full border border-[#dfe7d9] bg-white px-3 py-1.5 font-body text-xs font-semibold text-[#1f6b30] disabled:opacity-40"
                >
                  {sel[s.product_id] ? "Added" : `+ ${s.title}`}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {note && <p className="mx-4 mb-3 mt-3 rounded-xl bg-amber-50 p-3 font-body text-xs text-amber-900">{note}</p>}

      {/* Sticky bar: always visible while the list scrolls */}
      <div className="sticky bottom-16 z-20 rounded-b-[24px] bg-[#14301a] px-4 py-3 text-white shadow-[0_-6px_20px_rgba(20,48,26,0.25)] md:bottom-0">
        <div className="flex items-baseline justify-between">
          <span className="font-body text-sm text-[#cfe3c6]">
            {picked.length} {picked.length === 1 ? "item" : "items"} · <span className={pricing ? "opacity-60" : ""}>{money(total)}</span>
          </span>
          <span className="font-body text-xs text-[#d4ecc4]">{qualifies ? "Ready" : quote ? `${money(quote.shortfall)} to ${money(MIN)}` : `${money(0)} of ${money(MIN)}`}</span>
        </div>
        <div className="mb-3 mt-2 h-1.5 overflow-hidden rounded-full bg-white/15">
          <div className="h-full rounded-full bg-[#8fd16a] transition-all duration-500" style={{ width: `${progress}%` }} />
        </div>
        <button
          type="button"
          disabled={!qualifies || adding}
          onClick={() => setReview(true)}
          className="w-full rounded-full bg-[#f5c542] py-3 font-body text-sm font-bold text-[#14301a] transition active:scale-[0.98] disabled:opacity-40"
        >
          Review basket
        </button>
      </div>

      {/* Review */}
      {review && quote && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center md:p-6" role="dialog" aria-modal="true" aria-label="Review your basket">
          <div className="w-full max-w-md rounded-t-3xl bg-white p-5 md:rounded-3xl">
            <h3 className="font-body text-lg font-bold text-[#14301a]">Your basket</h3>
            <ul className="mt-3 max-h-[50vh] divide-y divide-[#eef2eb] overflow-y-auto">
              {quote.lines.map((l) => (
                <li key={l.product_id} className="flex justify-between gap-3 py-2.5 font-body text-sm">
                  <span className="text-[#2b3a2f]">{l.title}</span>
                  <span className="font-semibold text-[#14301a]">{money(l.price)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-between border-t border-[#eef2eb] pt-3 font-body text-base font-bold text-[#14301a]">
              <span>Total</span>
              <span>{money(quote.total)}</span>
            </div>
            <p className="mt-1 font-body text-xs text-[#6b7a66]">Delivery and packing are added at checkout.</p>
            <button
              type="button"
              autoFocus
              disabled={adding}
              onClick={addToBag}
              className="mt-5 w-full rounded-full bg-[#1f6b30] py-3 font-body text-sm font-bold text-white transition active:scale-[0.98] disabled:opacity-50"
            >
              {adding ? "Adding to bag…" : "Add to bag"}
            </button>
            <button type="button" onClick={() => setReview(false)} className="mt-2 w-full py-2 font-body text-sm text-[#5a6a5e]">
              Keep building
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
