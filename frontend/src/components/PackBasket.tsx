import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { DndContext, DragOverlay, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { Leaf, Minus, Plus, Trash2, ShoppingBasket, Search, Check } from "lucide-react";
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
  group: string;
}
interface Sel { mode: "tier" | "grams" | "units"; grams: string; units: number }
interface QuoteLine { product_id: string; title: string; grams: number | null; units: number | null; price: string }
interface Quote {
  lines: QuoteLine[];
  total: string;
  qualifies: boolean;
  shortfall: string;
  suggestion: { message: string } | null;
  suggestions: { product_id: string; title: string; image_url: string | null; tier_price: number }[];
}

const MIN = 300;
const TIERS = [30, 40] as const;
const GROUPS = ["Popular", "Everyday Essentials", "Greens", "Roots", "Gourds", "All Vegetables"] as const;

const money = (v: string | number) => {
  const n = Number(v);
  return `₹${Number.isInteger(n) ? n : n.toFixed(2)}`;
};

// Shown when a product has no photo: a clean leaf icon, the same as the rest of the store.
function ProductPhoto({ src, title, size }: { src: string | null; title: string; size: number }) {
  if (src) {
    return <img src={src} alt={title} loading="lazy" draggable={false} className="h-full w-full object-contain p-1 mix-blend-multiply" />;
  }
  return (
    <div className="flex h-full w-full items-center justify-center text-green-700/70" style={{ minWidth: size }}>
      <Leaf size={Math.round(size * 0.45)} aria-hidden="true" />
    </div>
  );
}

function TrayTile({ item, inBasket, tier, onAdd }: { item: CatalogItem; inBasket: boolean; tier: number; onAdd: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `tile-${item.id}`, data: { item } });
  const priceTag = item.kind === "weight" ? `₹${tier}` : money(item.sale_price);
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onAdd}
      {...listeners}
      {...attributes}
      style={{ touchAction: "pan-y" }}
      className={`group relative flex select-none flex-col items-center rounded-2xl bg-white p-2 text-center shadow-sm ring-1 ring-gray-100 transition ${
        isDragging ? "opacity-40" : "hover:-translate-y-0.5 hover:shadow-md"
      }`}
    >
      <div className="flex aspect-square w-full items-center justify-center rounded-xl bg-[#f6f1de]/70">
        <ProductPhoto src={item.image_url} title={item.title} size={96} />
      </div>
      <p className="mt-1.5 line-clamp-2 min-h-[2rem] font-body text-xs font-bold leading-tight text-gray-900">{item.title}</p>
      <span className="mt-0.5 rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-extrabold text-green-800">{priceTag}</span>
      {inBasket && (
        <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-green-700 text-white">
          <Check size={12} />
        </span>
      )}
    </button>
  );
}

function Basket({ children, bounce }: { children: React.ReactNode; bounce: number }) {
  const { setNodeRef, isOver } = useDroppable({ id: "basket" });
  return (
    <div
      ref={setNodeRef}
      className={`relative rounded-3xl p-4 transition ${isOver ? "bg-green-50 ring-2 ring-green-600" : "bg-white ring-1 ring-gray-100"} shadow-sm`}
    >
      <div key={bounce} className={`mx-auto flex h-24 w-40 items-end justify-center ${bounce ? "animate-[bounce_0.6s_ease-out_1]" : ""}`} aria-hidden="true">
        <ShoppingBasket size={84} className={`${isOver ? "text-green-700" : "text-green-900/80"} transition`} strokeWidth={1.6} />
      </div>
      <p className="mt-1 text-center font-body text-xs font-semibold text-gray-500">{isOver ? "Drop it in" : "Drag items here, or tap Add"}</p>
      {children}
    </div>
  );
}

export default function PackBasket() {
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [tier, setTier] = useState<(typeof TIERS)[number]>(30);
  const [group, setGroup] = useState<(typeof GROUPS)[number]>("Popular");
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState<Record<string, Sel>>({});
  const [quote, setQuote] = useState<Quote | null>(null);
  const [note, setNote] = useState("");
  const [review, setReview] = useState(false);
  const [adding, setAdding] = useState(false);
  const [bounce, setBounce] = useState(0);
  const [dragging, setDragging] = useState<CatalogItem | null>(null);
  const navigate = useNavigate();
  const { addPack } = useCart();

  useEffect(() => {
    api
      .get<{ items: CatalogItem[] }>("/custom-pack/catalog")
      .then((r) => setCatalog(r.data.items))
      .catch(() => setNote("We couldn't load vegetables. Please refresh."))
      .finally(() => setLoading(false));
  }, []);

  // Popular shows products in random order for now. It will be ranked by orders later.
  const shuffled = useMemo(() => {
    const copy = [...catalog];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }, [catalog]);

  const byId = useMemo(() => new Map(catalog.map((c) => [c.id, c])), [catalog]);
  const picked = Object.keys(sel);

  const visible = useMemo(() => {
    const base = group === "Popular" ? shuffled : group === "All Vegetables" ? catalog : catalog.filter((c) => c.group === group);
    const q = query.trim().toLowerCase();
    return q ? base.filter((c) => c.title.toLowerCase().includes(q)) : base;
  }, [group, catalog, shuffled, query]);

  const addItem = (c: CatalogItem) => {
    setSel((s) => {
      if (s[c.id]) {
        // Already in the basket: a piece or bunch gets one more, a weighed item stays as it is.
        return c.kind === "unit" ? { ...s, [c.id]: { ...s[c.id], units: Math.min(999, s[c.id].units + 1) } } : s;
      }
      return { ...s, [c.id]: { mode: c.kind === "weight" ? "tier" : "units", grams: "", units: 1 } };
    });
    setBounce((b) => b + 1);
  };
  const removeItem = (id: string) =>
    setSel((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });
  const patch = (id: string, change: Partial<Sel>) => setSel((s) => ({ ...s, [id]: { ...s[id], ...change } }));

  // Drag and drop: pointer on desktop, touch with a short hold on phones so scrolling still works.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } }),
  );
  const onDragStart = (e: { active: { data: { current?: { item?: CatalogItem } } } }) => setDragging(e.active.data.current?.item ?? null);
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    const item = e.active.data.current?.item as CatalogItem | undefined;
    if (item && e.over?.id === "basket") addItem(item);
  };

  // Quote on the server whenever the basket or the tier changes.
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
          setNote(typeof detail === "string" ? detail : "We couldn't price your basket. Please check your items.");
        });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, tier, byId]);

  const total = Number(quote?.total ?? 0);
  const qualifies = !!quote?.qualifies;
  const progress = Math.min(100, (total / MIN) * 100);

  const addToBag = async () => {
    setAdding(true);
    try {
      const selections = picked.map((id) => {
        const item = byId.get(id);
        const s = sel[id];
        if (item?.kind === "weight") {
          return s.mode === "tier" ? { product_id: id, mode: "tier" } : { product_id: id, mode: "grams", grams: Number(s.grams) || 0 };
        }
        return { product_id: id, mode: "units", units: s.units };
      });
      const res = await api.post<{ combo_id: string }>("/custom-pack/create", { tier_price: tier, selections });
      await addPack(res.data.combo_id, 1);
      navigate("/cart");
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      setNote(typeof detail === "string" ? detail : "We couldn't add your basket. Please try again.");
      setReview(false);
    } finally {
      setAdding(false);
    }
  };

  return (
    <section className="space-y-5">
      <div className="rounded-3xl bg-gradient-to-br from-[#0d3b1a] to-[#1d6b2c] p-5 text-white md:p-7">
        <p className="font-body text-[11px] font-bold uppercase tracking-[0.2em] text-yellow-300">Build your own basket</p>
        <h2 className="mt-1 font-body text-2xl font-extrabold leading-tight md:text-3xl">Pick what you love. We'll pack it fresh.</h2>
        <p className="mt-1 text-sm text-white/80">Minimum basket ₹{MIN}. No upper limit.</p>
        <div className="mt-4 grid max-w-sm grid-cols-2 gap-2">
          {TIERS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTier(t)}
              aria-pressed={tier === t}
              className={`rounded-2xl px-3 py-2.5 text-left transition ${tier === t ? "bg-yellow-300 text-green-950" : "bg-white/10 hover:bg-white/15"}`}
            >
              <span className="block font-body text-xl font-extrabold">₹{t}</span>
              <span className="block text-[11px] font-semibold opacity-80">per vegetable</span>
            </button>
          ))}
        </div>
      </div>

      <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
        <div className="grid gap-5 md:grid-cols-[1fr_360px] md:items-start">
          {/* Tray */}
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-full bg-white px-4 py-2.5 shadow-sm ring-1 ring-gray-100">
              <Search size={16} className="text-gray-400" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search vegetables"
                className="w-full bg-transparent font-body text-sm outline-none"
              />
            </div>
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {GROUPS.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGroup(g)}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 font-body text-xs font-bold transition ${
                    group === g ? "bg-green-800 text-white" : "bg-white text-gray-700 ring-1 ring-gray-200"
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
            {loading ? (
              <p className="text-sm text-gray-500">Loading vegetables…</p>
            ) : (
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-5">
                {visible.map((c) => (
                  <TrayTile key={c.id} item={c} inBasket={!!sel[c.id]} tier={tier} onAdd={() => addItem(c)} />
                ))}
              </div>
            )}
          </div>

          {/* Basket */}
          <aside className="space-y-3 md:sticky md:top-24">
            <Basket bounce={bounce}>
              <div className="mt-3 flex items-baseline justify-between">
                <p className="font-body text-sm font-extrabold text-gray-900">My basket ({picked.length})</p>
                <p className="font-body text-base font-extrabold text-gray-900">{money(total)}</p>
              </div>

              <div className="mt-2">
                <div className="h-2.5 overflow-hidden rounded-full bg-gray-100">
                  <div className={`h-full rounded-full transition-all duration-500 ${qualifies ? "bg-green-600" : "bg-yellow-400"}`} style={{ width: `${progress}%` }} />
                </div>
                <p className="mt-1.5 text-xs font-semibold text-gray-600">
                  {qualifies ? "Your basket is ready!" : quote ? `Just ${money(quote.shortfall)} more to complete your basket` : `₹0 / ₹${MIN}`}
                </p>
              </div>

              <ul className="mt-3 max-h-[46vh] space-y-2 overflow-y-auto pr-1">
                {picked.length === 0 && <li className="py-6 text-center text-sm text-gray-500">Your basket is empty. Drag or tap a vegetable.</li>}
                {picked.map((id) => {
                  const c = byId.get(id);
                  const s = sel[id];
                  if (!c) return null;
                  const line = quote?.lines.find((l) => l.product_id === id);
                  return (
                    <li key={id} className="rounded-2xl bg-[#f6f1de]/60 p-2.5">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white">
                          <ProductPhoto src={c.image_url} title={c.title} size={44} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-body text-sm font-bold text-gray-900">{c.title}</p>
                          <p className="text-[11px] font-semibold text-gray-600">{line ? (line.grams ? `${line.grams} g` : `${line.units} ×`) : "…"} · {line ? money(line.price) : ""}</p>
                        </div>
                        <button type="button" onClick={() => removeItem(id)} aria-label={`Remove ${c.title}`} className="text-gray-400 hover:text-red-700">
                          <Trash2 size={16} />
                        </button>
                      </div>
                      {c.kind === "weight" ? (
                        <div className="mt-2 flex items-center gap-2">
                          <div className="grid flex-1 grid-cols-2 gap-1 rounded-full bg-white p-1 text-[11px] font-bold">
                            <button type="button" onClick={() => patch(id, { mode: "tier" })} className={`rounded-full py-1 ${s.mode === "tier" ? "bg-green-700 text-white" : "text-gray-700"}`}>
                              ₹{tier}
                            </button>
                            <button type="button" onClick={() => patch(id, { mode: "grams" })} className={`rounded-full py-1 ${s.mode === "grams" ? "bg-green-700 text-white" : "text-gray-700"}`}>
                              Grams
                            </button>
                          </div>
                          {s.mode === "grams" && (
                            <input
                              inputMode="numeric"
                              value={s.grams}
                              onChange={(e) => patch(id, { grams: e.target.value.replace(/\D/g, "") })}
                              placeholder="g"
                              className="w-20 rounded-xl border border-gray-200 bg-white px-2 py-1.5 text-sm"
                            />
                          )}
                        </div>
                      ) : (
                        <div className="mt-2 flex items-center justify-between rounded-full bg-white px-1.5 py-0.5">
                          <button type="button" onClick={() => patch(id, { units: Math.max(1, s.units - 1) })} aria-label="Fewer" className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-gray-100">
                            <Minus size={14} />
                          </button>
                          <span className="font-body text-sm font-bold">{s.units}</span>
                          <button type="button" onClick={() => patch(id, { units: Math.min(999, s.units + 1) })} aria-label="More" className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-gray-100">
                            <Plus size={14} />
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {quote && !quote.qualifies && quote.suggestions.length > 0 && (
                <div className="mt-3 rounded-2xl bg-yellow-50 p-3 ring-1 ring-yellow-200">
                  <p className="font-body text-xs font-extrabold text-gray-900">Add more to reach ₹{MIN}</p>
                  <p className="text-[11px] text-gray-700">{quote.suggestion?.message}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {quote.suggestions.map((s) => {
                      const c = byId.get(s.product_id);
                      return (
                        <button key={s.product_id} type="button" disabled={!c || !!sel[s.product_id]} onClick={() => c && addItem(c)} className="rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-green-800 ring-1 ring-green-200 disabled:opacity-50">
                          {sel[s.product_id] ? "Added" : `+ ${s.title} ₹${s.tier_price}`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {note && <p className="mt-3 rounded-2xl bg-amber-50 p-2.5 text-xs text-amber-900">{note}</p>}

              <button
                type="button"
                disabled={!qualifies}
                onClick={() => setReview(true)}
                className="mt-3 w-full rounded-2xl bg-green-700 py-3 font-body text-sm font-extrabold text-white transition disabled:bg-gray-200 disabled:text-gray-500"
              >
                REVIEW MY BASKET
              </button>
            </Basket>
          </aside>
        </div>

        <DragOverlay>
          {dragging ? (
            <div className="flex w-20 flex-col items-center rounded-2xl bg-white p-1.5 shadow-xl ring-2 ring-green-600">
              <div className="flex aspect-square w-full items-center justify-center rounded-xl bg-[#f6f1de]">
                <ProductPhoto src={dragging.image_url} title={dragging.title} size={60} />
              </div>
              <p className="mt-1 line-clamp-1 text-[10px] font-bold text-gray-900">{dragging.title}</p>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {review && quote && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center md:p-6" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-t-3xl bg-white p-5 shadow-2xl md:rounded-3xl md:p-6">
            <h3 className="font-body text-xl font-extrabold text-gray-900">Your basket</h3>
            <ul className="mt-3 max-h-[50vh] divide-y divide-gray-100 overflow-y-auto">
              {quote.lines.map((l) => (
                <li key={l.product_id} className="flex justify-between gap-3 py-2 text-sm">
                  <span className="text-gray-800">{l.title}</span>
                  <span className="shrink-0 font-semibold text-gray-900">{l.grams ? `${l.grams} g` : `${l.units} ×`} · {money(l.price)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-between border-t border-gray-100 pt-3 font-body text-lg font-extrabold text-gray-900">
              <span>Total</span>
              <span>{money(quote.total)}</span>
            </div>
            <p className="mt-1 text-xs text-gray-500">Delivery and packing are added at checkout.</p>
            <button type="button" disabled={adding} onClick={addToBag} className="mt-5 w-full rounded-2xl bg-green-700 py-3 font-body text-sm font-extrabold text-white disabled:bg-gray-300">
              {adding ? "Adding to bag…" : "Add to bag"}
            </button>
            <button type="button" onClick={() => setReview(false)} className="mt-2 w-full py-2 text-sm font-semibold text-gray-600">
              Keep building
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
