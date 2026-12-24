import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { DndContext, DragOverlay, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { Leaf, Minus, Plus, Trash2, Search, Check } from "lucide-react";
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
const RING = 6;

const money = (v: string | number) => {
  const n = Number(v);
  return `₹${Number.isInteger(n) ? n : n.toFixed(2)}`;
};

// Product photo as it is in the catalogue. A leaf icon stands in when a product has no photo.
function Photo({ src, title, className = "" }: { src: string | null; title: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt={title}
        loading="lazy"
        draggable={false}
        onError={() => setFailed(true)}
        className={`h-full w-full object-contain mix-blend-multiply ${className}`}
      />
    );
  }
  return (
    <div className={`flex h-full w-full items-center justify-center text-green-700/60 ${className}`}>
      <Leaf size={28} aria-hidden="true" />
    </div>
  );
}

// Original woven basket, drawn in SVG for this app.
function WovenBasket({ count, pulse, over }: { count: number; pulse: number; over: boolean }) {
  return (
    <div key={pulse} className={`relative mx-auto flex h-40 w-40 items-end justify-center md:h-52 md:w-52 ${pulse ? "animate-[bounce_0.55s_ease-out_1] motion-reduce:animate-none" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 200 200" className="h-full w-full drop-shadow-[0_10px_14px_rgba(18,61,34,0.25)]">
        <ellipse cx="100" cy="186" rx="70" ry="10" fill="#123d22" opacity="0.18" />
        <path d="M46 98 Q100 46 154 98" fill="none" stroke="#9a6a2f" strokeWidth="9" strokeLinecap="round" />
        <path d="M30 96 L170 96 L152 176 Q150 182 142 182 L58 182 Q50 182 48 176 Z" fill={over ? "#e0a84a" : "#c98a3c"} />
        {[0, 1, 2, 3, 4].map((i) => (
          <path key={i} d={`M${34 + i * 3} ${108 + i * 15} L${166 - i * 3} ${108 + i * 15}`} stroke="#8a5a26" strokeWidth="4" opacity="0.55" />
        ))}
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path key={`v${i}`} d={`M${56 + i * 19} 98 L${58 + i * 17} 180`} stroke="#8a5a26" strokeWidth="2.5" opacity="0.4" />
        ))}
        <rect x="26" y="90" width="148" height="12" rx="6" fill="#b07433" />
        <circle cx="100" cy="150" r="22" fill="#fff8e1" opacity="0.2" />
      </svg>
      {count > 0 && (
        <span className="absolute -right-1 top-2 flex h-8 min-w-8 items-center justify-center rounded-full bg-[#123d22] px-2 font-body text-xs font-extrabold text-yellow-300 shadow-md">
          {count}
        </span>
      )}
    </div>
  );
}

function Draggable({ item, children, onTap }: { item: CatalogItem; children: React.ReactNode; onTap: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `item-${item.id}`, data: { item } });
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onTap}
      {...listeners}
      {...attributes}
      style={{ touchAction: "pan-y" }}
      className={`group flex select-none flex-col items-center text-center transition ${isDragging ? "opacity-30" : ""}`}
    >
      {children}
    </button>
  );
}

function Dock({ children, pulse }: { children: React.ReactNode; pulse: number }) {
  const { setNodeRef, isOver } = useDroppable({ id: "basket" });
  return (
    <div ref={setNodeRef} className={`rounded-3xl p-4 transition ${isOver ? "bg-[#e9f5dc] ring-2 ring-[#7bc043]" : "bg-white/90 ring-1 ring-[#e7dfc6]"} shadow-[0_8px_24px_rgba(18,61,34,0.10)]`} data-pulse={pulse}>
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
  const [pulse, setPulse] = useState(0);
  const [dragging, setDragging] = useState<CatalogItem | null>(null);
  const navigate = useNavigate();
  const { addPack } = useCart();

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

  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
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

  // Popular is shuffled for now. It will be ranked by orders later.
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

  const ring = visible.slice(0, RING);

  const unitCap = (c: CatalogItem) => Math.max(1, Math.min(999, Math.floor(c.stock)));

  const addItem = (c: CatalogItem) => {
    setSel((s) => {
      if (s[c.id]) {
        return c.kind === "unit" ? { ...s, [c.id]: { ...s[c.id], units: Math.min(unitCap(c), s[c.id].units + 1) } } : s;
      }
      return { ...s, [c.id]: { mode: c.kind === "weight" ? "tier" : "units", grams: "", units: 1 } };
    });
    setPulse((p) => p + 1);
  };
  const removeItem = (id: string) =>
    setSel((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });
  const patch = (id: string, change: Partial<Sel>) => setSel((s) => ({ ...s, [id]: { ...s[id], ...change } }));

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

  const selectionsPayload = () =>
    picked.map((id) => {
      const item = byId.get(id);
      const s = sel[id];
      if (item?.kind === "weight") {
        return s.mode === "tier" ? { product_id: id, mode: "tier" } : { product_id: id, mode: "grams", grams: Number(s.grams) || 0 };
      }
      return { product_id: id, mode: "units", units: s.units };
    });

  useEffect(() => {
    if (picked.length === 0) {
      setQuote(null);
      setNote("");
      return;
    }
    const selections = selectionsPayload();
    if (selections.some((x: any) => x.mode === "grams" && !x.grams)) {
      setQuote(null);
      setNote("Type the grams for your weighed items to see the price.");
      return;
    }
    let live = true;
    const t = setTimeout(() => {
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
          setNote(typeof detail === "string" ? detail : "We couldn't price your basket. Please check your items.");
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, tier, byId]);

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

  // Ring positions: items sit evenly around the basket, starting at the top.
  const ringPos = (i: number, n: number) => {
    const angle = (-90 + (360 / n) * i) * (Math.PI / 180);
    return { left: `${50 + 40 * Math.cos(angle)}%`, top: `${50 + 40 * Math.sin(angle)}%` };
  };

  return (
    <section className="space-y-5">
      <div className="text-center">
        <p className="font-body text-[11px] font-bold uppercase tracking-[0.22em] text-[#7a6a2c]">Build your own basket</p>
        <h2 className="mt-1 font-body text-2xl font-extrabold leading-tight text-[#123d22] md:text-3xl">Pick fresh. Mix your way.</h2>
        <p className="mt-1 text-sm text-[#4a5a4e]">Minimum basket ₹{MIN}. Drag a vegetable into the basket, or tap it.</p>
        <div className="mt-3 inline-flex items-center gap-2 rounded-full bg-[#fff1b8] px-4 py-1.5 font-body text-xs font-extrabold text-[#123d22] ring-1 ring-[#e8c24a]">
          Minimum basket ₹{MIN}
        </div>
      </div>

      <div className="flex justify-center gap-2">
        {TIERS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTier(t)}
            aria-pressed={tier === t}
            className={`rounded-2xl px-5 py-2 font-body text-sm font-extrabold transition ${tier === t ? "bg-[#123d22] text-white shadow-md" : "bg-white text-[#123d22] ring-1 ring-[#e7dfc6]"}`}
          >
            ₹{t} <span className="text-[11px] font-semibold opacity-75">per vegetable</span>
          </button>
        ))}
      </div>

      <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
        <div className="grid gap-5 md:grid-cols-[1fr_360px] md:items-start">
          {/* Stage: basket in the centre, vegetables around it */}
          <div className="relative mx-auto aspect-square w-full max-w-[420px] rounded-[32px] bg-gradient-to-b from-[#fbf7e6] to-[#eef5e4] ring-1 ring-[#e7dfc6]">
            <div className="absolute inset-[18%] flex items-center justify-center">
              <Dock pulse={pulse}>
                <WovenBasket count={picked.length} pulse={pulse} over={false} />
              </Dock>
            </div>
            {ring.map((c, i) => {
              const pos = ringPos(i, ring.length);
              return (
                <div key={c.id} className="absolute w-[30%] -translate-x-1/2 -translate-y-1/2" style={pos}>
                  <Draggable item={c} onTap={() => addItem(c)}>
                    <span className={`relative flex aspect-square w-full items-center justify-center rounded-full bg-white shadow-md ring-1 ring-[#e7dfc6] transition ${sel[c.id] ? "ring-2 ring-[#7bc043]" : ""}`}>
                      <span className="h-[78%] w-[78%]"><Photo src={c.image_url} title={c.title} /></span>
                      {sel[c.id] && (
                        <span className="absolute -right-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#7bc043] text-white">
                          <Check size={12} />
                        </span>
                      )}
                    </span>
                    <span className="mt-1 max-w-full truncate font-body text-[11px] font-extrabold text-[#123d22]">{c.title}</span>
                    <span className="rounded-full bg-[#e8c24a] px-2 py-0.5 font-body text-[10px] font-extrabold text-[#123d22]">
                      {c.kind === "weight" ? `₹${tier}` : money(c.sale_price)}
                    </span>
                  </Draggable>
                </div>
              );
            })}
          </div>

          {/* Summary */}
          <aside className="space-y-3 md:sticky md:top-24">
            <div className="rounded-3xl bg-[#123d22] p-4 text-white shadow-lg">
              <div className="flex items-center justify-between">
                <p className="font-body text-sm font-extrabold">Your basket</p>
                <p className="font-body text-xs font-semibold text-white/70">{picked.length} items</p>
              </div>
              <p className="mt-1 font-body text-2xl font-extrabold">
                {money(total)} <span className="text-base font-semibold text-white/60">/ ₹{MIN}</span>
              </p>
              <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-white/15">
                <div className={`h-full rounded-full transition-all duration-500 ${qualifies ? "bg-[#7bc043]" : "bg-[#e8c24a]"}`} style={{ width: `${progress}%` }} />
              </div>
              <p aria-live="polite" className="mt-2 text-xs font-semibold text-[#f5e08a]">
                {qualifies ? "Your basket is ready!" : quote ? `Just ${money(quote.shortfall)} more!` : `Start with any vegetable`}
              </p>
            </div>

            <div className="rounded-3xl bg-white p-3 shadow-sm ring-1 ring-[#e7dfc6]">
              <ul className="max-h-[42vh] space-y-2 overflow-y-auto pr-1">
                {picked.length === 0 && <li className="py-6 text-center text-sm text-[#6b7a6e]">Your basket is empty.</li>}
                {picked.map((id) => {
                  const c = byId.get(id);
                  const s = sel[id];
                  if (!c) return null;
                  const line = quote?.lines.find((l) => l.product_id === id);
                  return (
                    <li key={id} className="rounded-2xl bg-[#faf6ea] p-2.5">
                      <div className="flex items-center gap-2.5">
                        <div className="h-11 w-11 shrink-0 rounded-full bg-white p-1"><Photo src={c.image_url} title={c.title} /></div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-body text-sm font-extrabold text-[#123d22]">{c.title}</p>
                          <p className="text-[11px] font-semibold text-[#5a6a5e]">
                            {line ? (line.grams ? `${line.grams} g` : `${line.units} ×`) : "…"} · {line ? money(line.price) : ""}
                          </p>
                        </div>
                        <button type="button" onClick={() => removeItem(id)} aria-label={`Remove ${c.title}`} className="text-[#8a968c] hover:text-red-700">
                          <Trash2 size={16} />
                        </button>
                      </div>
                      {c.kind === "weight" ? (
                        <div className="mt-2 flex items-center gap-2">
                          <div className="grid flex-1 grid-cols-2 gap-1 rounded-full bg-white p-1 text-[11px] font-bold">
                            <button type="button" onClick={() => patch(id, { mode: "tier" })} className={`rounded-full py-1 ${s.mode === "tier" ? "bg-[#123d22] text-white" : "text-[#123d22]"}`}>₹{tier}</button>
                            <button type="button" onClick={() => patch(id, { mode: "grams" })} className={`rounded-full py-1 ${s.mode === "grams" ? "bg-[#123d22] text-white" : "text-[#123d22]"}`}>Grams</button>
                          </div>
                          {s.mode === "grams" && (
                            <input inputMode="numeric" value={s.grams} onChange={(e) => patch(id, { grams: e.target.value.replace(/\D/g, "") })} placeholder="g" className="w-20 rounded-xl border border-[#e7dfc6] bg-white px-2 py-1.5 text-sm" />
                          )}
                        </div>
                      ) : (
                        <div className="mt-2 flex items-center justify-between rounded-full bg-white px-1.5 py-0.5">
                          <button type="button" onClick={() => patch(id, { units: Math.max(1, s.units - 1) })} aria-label="Fewer" className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-[#f1ecdb]"><Minus size={14} /></button>
                          <span className="font-body text-sm font-extrabold text-[#123d22]">{s.units}</span>
                          <button type="button" disabled={s.units >= unitCap(c)} onClick={() => patch(id, { units: Math.min(unitCap(c), s.units + 1) })} aria-label="More" className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-[#f1ecdb] disabled:opacity-40"><Plus size={14} /></button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {quote && !quote.qualifies && quote.suggestions.length > 0 && (
                <div className="mt-3 rounded-2xl bg-[#fff8dc] p-3 ring-1 ring-[#f0d878]">
                  <p className="font-body text-xs font-extrabold text-[#123d22]">Add more to reach ₹{MIN}</p>
                  <p className="text-[11px] text-[#5a4d1e]">{quote.suggestion?.message}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {quote.suggestions.map((s) => {
                      const c = byId.get(s.product_id);
                      return (
                        <button key={s.product_id} type="button" disabled={!c || !!sel[s.product_id]} onClick={() => c && addItem(c)} className="rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-[#123d22] ring-1 ring-[#e7dfc6] disabled:opacity-50">
                          {sel[s.product_id] ? "Added" : `+ ${s.title} ₹${s.tier_price}`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {note && <p className="mt-3 rounded-2xl bg-amber-50 p-2.5 text-xs text-amber-900">{note}</p>}

              <button type="button" disabled={!qualifies} onClick={() => setReview(true)} className="mt-3 w-full rounded-2xl bg-[#123d22] py-3 font-body text-sm font-extrabold text-white transition disabled:bg-[#e3e0d2] disabled:text-[#8a8a7a]">
                Review my basket
              </button>
            </div>
          </aside>
        </div>

        {/* Category tabs and the full vegetable row */}
        <div className="space-y-3">
          <div className="flex items-center gap-2 rounded-full bg-white px-4 py-2.5 shadow-sm ring-1 ring-[#e7dfc6]">
            <Search size={16} className="text-[#8a968c]" aria-hidden="true" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search vegetables" className="w-full bg-transparent font-body text-sm outline-none" />
          </div>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {GROUPS.map((g) => (
              <button key={g} type="button" onClick={() => setGroup(g)} className={`shrink-0 rounded-full px-3.5 py-1.5 font-body text-xs font-bold transition ${group === g ? "bg-[#123d22] text-white" : "bg-white text-[#123d22] ring-1 ring-[#e7dfc6]"}`}>
                {g}
              </button>
            ))}
          </div>
          {loadFailed && (
            <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">
              We couldn't load vegetables.{" "}
              <button type="button" onClick={() => setReloadKey((k) => k + 1)} className="font-bold underline">Try again</button>
            </div>
          )}
          {!loading && !loadFailed && visible.length === 0 && (
            <p className="rounded-2xl bg-white p-4 text-center text-sm text-[#5a6a5e] ring-1 ring-[#e7dfc6]">Nothing here yet. Try another tab or search.</p>
          )}
          {loading ? (
            <p className="text-sm text-[#6b7a6e]">Loading vegetables…</p>
          ) : (
            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
              {visible.map((c) => (
                <Draggable key={c.id} item={c} onTap={() => addItem(c)}>
                  <span className={`flex aspect-square w-full items-center justify-center rounded-2xl bg-white p-2 shadow-sm ring-1 ring-[#e7dfc6] ${sel[c.id] ? "ring-2 ring-[#7bc043]" : ""}`}>
                    <span className="h-full w-full"><Photo src={c.image_url} title={c.title} /></span>
                  </span>
                  <span className="mt-1 line-clamp-2 min-h-[2rem] font-body text-xs font-bold leading-tight text-[#123d22]">{c.title}</span>
                  <span className="rounded-full bg-[#e8c24a] px-2 py-0.5 font-body text-[10px] font-extrabold text-[#123d22]">{c.kind === "weight" ? `₹${tier}` : money(c.sale_price)}</span>
                </Draggable>
              ))}
            </div>
          )}
        </div>

        <DragOverlay>
          {dragging ? (
            <div className="flex w-20 flex-col items-center rounded-2xl bg-white p-1.5 shadow-xl ring-2 ring-[#7bc043]">
              <div className="flex aspect-square w-full items-center justify-center rounded-xl bg-[#faf6ea] p-1"><Photo src={dragging.image_url} title={dragging.title} /></div>
              <p className="mt-1 line-clamp-1 text-[10px] font-bold text-[#123d22]">{dragging.title}</p>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {review && quote && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#0d2a18]/50 md:items-center md:p-6" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-t-3xl bg-white p-5 shadow-2xl md:rounded-3xl md:p-6">
            <h3 className="font-body text-xl font-extrabold text-[#123d22]">Your basket</h3>
            <ul className="mt-3 max-h-[50vh] divide-y divide-[#f1ecdb] overflow-y-auto">
              {quote.lines.map((l) => (
                <li key={l.product_id} className="flex justify-between gap-3 py-2 text-sm">
                  <span className="text-[#2b3a2f]">{l.title}</span>
                  <span className="shrink-0 font-semibold text-[#123d22]">{l.grams ? `${l.grams} g` : `${l.units} ×`} · {money(l.price)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-between border-t border-[#f1ecdb] pt-3 font-body text-lg font-extrabold text-[#123d22]">
              <span>Total</span>
              <span>{money(quote.total)}</span>
            </div>
            <p className="mt-1 text-xs text-[#6b7a6e]">Delivery and packing are added at checkout.</p>
            <button type="button" disabled={adding} onClick={addToBag} className="mt-5 w-full rounded-2xl bg-[#123d22] py-3 font-body text-sm font-extrabold text-white disabled:bg-[#c9c9bd]">
              {adding ? "Adding to bag…" : "Add to bag"}
            </button>
            <button type="button" onClick={() => setReview(false)} className="mt-2 w-full py-2 text-sm font-semibold text-[#5a6a5e]">Keep building</button>
          </div>
        </div>
      )}
    </section>
  );
}
