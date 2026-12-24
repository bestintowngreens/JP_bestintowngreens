import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { Leaf, Minus, Plus, X, Search, Check } from "lucide-react";
import { api } from "../lib/api";
import { useCart } from "../hooks/useCart";

/* ----------------------------- types ----------------------------- */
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

/* ----------------------------- constants ----------------------------- */
const MIN = 300;
const TIERS = [30, 40] as const;
const GROUPS = ["Popular", "Everyday Essentials", "Greens", "Roots", "Gourds", "All Vegetables"] as const;
const RING = 6;

const money = (v: string | number) => {
  const n = Number(v);
  return `₹${Number.isInteger(n) ? n : n.toFixed(2)}`;
};

function haptic(ms: number) {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try { navigator.vibrate(ms); } catch { /* ignore */ }
  }
}

/* ----------------------------- Photo ----------------------------- */
function Photo({ src, title, size }: { src: string | null; title: string; size: number }) {
  const [failed, setFailed] = useState(false);
  const inner = src && !failed ? (
    <img
      src={src}
      alt={title}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
      className="h-full w-full object-contain mix-blend-multiply"
    />
  ) : (
    <Leaf size={Math.round(size * 0.4)} className="text-green-700/60" aria-hidden="true" />
  );
  return (
    <span className="flex items-center justify-center overflow-hidden rounded-full bg-[#f6f1de] p-[10%]" style={{ width: size, height: size }}>
      {inner}
    </span>
  );
}

/* ----------------------------- WovenBasket ----------------------------- */
function WovenBasket({ pulse, over, shake }: { pulse: number; over: boolean; shake: boolean }) {
  return (
    <div className={`relative flex h-full w-full items-end justify-center ${shake ? "animate-[shake_0.2s_ease-in-out_1] motion-reduce:animate-none" : ""}`} aria-hidden="true">
      <svg
        viewBox="0 0 200 200"
        key={pulse}
        className={`h-[86%] w-[86%] origin-bottom drop-shadow-[0_8px_12px_rgba(18,61,34,0.22)] transition-transform duration-200 ease-out ${
          over ? "scale-[1.06]" : "scale-100"
        } ${pulse ? "animate-[basketBounce_0.45s_ease-out_1]" : ""} motion-reduce:animate-none`}
      >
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
      </svg>
    </div>
  );
}

/* ----------------------------- Draggable tile ----------------------------- */
function Draggable({ item, ring, onTap, children }: { item: CatalogItem; ring?: boolean; onTap: (e: React.MouseEvent) => void; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `item-${item.id}`, data: { item } });
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onTap}
      {...listeners}
      {...attributes}
      style={{ touchAction: ring ? "pan-y" : "pan-y" }}
      className={`flex select-none flex-col items-center text-center transition-transform duration-150 ${isDragging ? "scale-95 opacity-30" : "active:scale-95"}`}
    >
      {children}
    </button>
  );
}

/* ----------------------------- Basket drop target ----------------------------- */
function BasketTarget({ children, count, pulse, shake }: { children: React.ReactNode; count: number; pulse: number; shake: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: "basket" });
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[400px]">
      <div ref={setNodeRef} className={`absolute left-1/2 top-1/2 h-[62%] w-[62%] -translate-x-1/2 -translate-y-1/2 rounded-full transition ${isOver ? "bg-[#e6f4d8] ring-4 ring-[#7bc043]/70" : "ring-0"}`} aria-hidden="true" />
      <div className="pointer-events-none absolute inset-0 rounded-[32px] bg-gradient-to-b from-[#fbf7e6] to-[#eef5e4] ring-1 ring-[#e7dfc6]" />
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[46%] w-[46%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/70 shadow-inner">
        <WovenBasket pulse={pulse} over={isOver} shake={shake} />
      </div>
      {count > 0 && (
        <span className="pointer-events-none absolute left-1/2 top-[14%] -translate-x-1/2 rounded-full bg-[#123d22] px-3 py-1 font-body text-[11px] font-extrabold text-yellow-300">
          {count} in basket
        </span>
      )}
      {children}
      <p className="pointer-events-none absolute bottom-3 left-0 right-0 text-center font-body text-[11px] font-semibold text-[#6b7a6e]">
        {isOver ? "Drop it in" : "Drag a vegetable here, or tap to add"}
      </p>
    </div>
  );
}

/* ----------------------------- +1 chip ----------------------------- */
function PlusOne({ x, y, id }: { x: number; y: number; id: number }) {
  return (
    <span
      key={id}
      style={{ left: x, top: y }}
      className="pointer-events-none fixed z-[60] -translate-x-1/2 -translate-y-1/2 font-body text-sm font-extrabold text-[#123d22] animate-[floatUp_0.7s_ease-out_1] motion-reduce:animate-none"
      aria-hidden="true"
    >
      +1
    </span>
  );
}

/* ----------------------------- main ----------------------------- */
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
  const [pulse, setPulse] = useState(0);
  const [shake, setShake] = useState(false);
  const [dragging, setDragging] = useState<CatalogItem | null>(null);
  const [chips, setChips] = useState<{ id: number; x: number; y: number }[]>([]);
  const [announce, setAnnounce] = useState("");
  const navigate = useNavigate();
  const { addPack } = useCart();
  const chipId = useRef(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadFailed(false);
    api
      .get<{ items: CatalogItem[] }>("/custom-pack/catalog")
      .then((r) => { if (live) setCatalog(r.data.items); })
      .catch(() => { if (live) setLoadFailed(true); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [reloadKey]);

  useEffect(() => {
    if (!review) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !adding) setReview(false); };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [review, adding]);

  const shuffled = useMemo(() => {
    const copy = [...catalog];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }, [catalog]);

  const byId = useMemo(() => new Map(catalog.map((c) => [c.id, c])), [catalog]);
  const picked = useMemo(() => Object.keys(sel).filter((id) => byId.has(id)), [sel, byId]);

  const visible = useMemo(() => {
    const base = group === "Popular" ? shuffled : group === "All Vegetables" ? catalog : catalog.filter((c) => c.group === group);
    const q = query.trim().toLowerCase();
    return q ? base.filter((c) => c.title.toLowerCase().includes(q)) : base;
  }, [group, catalog, shuffled, query]);

  const ring = useMemo(() => visible.slice(0, RING), [visible]);
  const unitCap = useCallback((c: CatalogItem) => Math.max(1, Math.min(999, Math.floor(c.stock))), []);

  const spawnChip = useCallback((clientX?: number, clientY?: number) => {
    const id = ++chipId.current;
    const x = clientX ?? window.innerWidth / 2;
    const y = clientY ?? window.innerHeight / 2;
    setChips((c) => [...c, { id, x, y }]);
    window.setTimeout(() => setChips((c) => c.filter((ch) => ch.id !== id)), 700);
  }, []);

  const addItem = useCallback((c: CatalogItem, clientX?: number, clientY?: number) => {
    setSel((s) => {
      if (s[c.id]) {
        if (c.kind === "unit") return { ...s, [c.id]: { ...s[c.id], units: Math.min(unitCap(c), s[c.id].units + 1) } };
        return s;
      }
      return { ...s, [c.id]: { mode: c.kind === "weight" ? "tier" : "units", grams: "", units: 1 } };
    });
    setPulse((p) => p + 1);
    haptic(15);
    spawnChip(clientX, clientY);
    setAnnounce(`${c.title} added to basket`);
  }, [unitCap, spawnChip]);

  const removeItem = useCallback((id: string) => {
    setSel((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });
    setAnnounce("Item removed from basket");
  }, []);

  const patch = useCallback((id: string, change: Partial<Sel>) => {
    setSel((s) => ({ ...s, [id]: { ...s[id], ...change } }));
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );

  const onDragStart = (e: DragStartEvent) => {
    const item = e.active.data.current?.item as CatalogItem | undefined;
    setDragging(item ?? null);
    haptic(10);
  };

  const onDragEnd = (e: DragEndEvent) => {
    const item = e.active.data.current?.item as CatalogItem | undefined;
    if (item && e.over?.id === "basket") {
      addItem(item);
    } else if (item) {
      setShake(true);
      window.setTimeout(() => setShake(false), 220);
    }
    setDragging(null);
  };

  const onDragCancel = () => setDragging(null);

  const selectionsPayload = useCallback(
    () =>
      picked.map((id) => {
        const item = byId.get(id);
        const s = sel[id];
        if (item?.kind === "weight") {
          return s.mode === "tier"
            ? { product_id: id, mode: "tier" }
            : { product_id: id, mode: "grams", grams: Number(s.grams) || 0 };
        }
        return { product_id: id, mode: "units", units: s.units };
      }),
    [picked, byId, sel],
  );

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
      setNote("Type the grams for your weighed items to see the price.");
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
          setNote(typeof detail === "string" ? detail : "We couldn't price your basket. Please check your items.");
        })
        .finally(() => { if (live) setPricing(false); });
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
      haptic(30);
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

  const ringPos = (i: number, n: number) => {
    const angle = (-90 + (360 / n) * i) * (Math.PI / 180);
    const radius = n <= 4 ? 34 : 37;
    return { left: `${50 + radius * Math.cos(angle)}%`, top: `${50 + radius * Math.sin(angle)}%` };
  };

  const tapPoint = (e: React.MouseEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  return (
    <section className="space-y-5">
      <p className="sr-only" aria-live="polite">{announce}</p>

      <div className="text-center">
        <p className="font-body text-[11px] font-bold uppercase tracking-[0.22em] text-[#7a6a2c]">Build your own basket</p>
        <h2 className="mt-1 font-body text-2xl font-extrabold leading-tight text-[#123d22] md:text-3xl">Pick fresh. Mix your way.</h2>
        <p className="mt-1 text-sm text-[#4a5a4e]">Minimum basket ₹{MIN}. Drag a vegetable into the basket, or tap it.</p>
      </div>

      <div className="flex justify-center gap-2">
        {TIERS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTier(t)}
            aria-pressed={tier === t}
            className={`rounded-full px-5 py-2 font-body text-sm font-extrabold transition ${tier === t ? "bg-[#123d22] text-white" : "bg-white text-[#123d22] ring-1 ring-[#e7dfc6]"}`}
          >
            ₹{t} each
          </button>
        ))}
      </div>

      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={onDragCancel}>
        <div className="grid gap-5 md:grid-cols-[1fr_340px] md:items-start">
          <BasketTarget count={picked.length} pulse={pulse} shake={shake}>
            {ring.map((c, i) => {
              const pos = ringPos(i, ring.length);
              return (
                <div key={c.id} className="absolute w-20 -translate-x-1/2 -translate-y-1/2" style={pos}>
                  <Draggable item={c} ring onTap={(e) => { const p = tapPoint(e); addItem(c, p.x, p.y); }}>
                    <span className={`relative flex items-center justify-center rounded-full shadow-md ring-2 transition ${sel[c.id] ? "ring-[#7bc043]" : "ring-white"}`}>
                      <Photo src={c.image_url} title={c.title} size={64} />
                      {sel[c.id] && (
                        <span className="absolute -right-0.5 -top-0.5 flex h-5 w-5 animate-[popIn_0.25s_cubic-bezier(0.34,1.56,0.64,1)_1] items-center justify-center rounded-full bg-[#7bc043] text-white motion-reduce:animate-none">
                          <Check size={12} />
                        </span>
                      )}
                    </span>
                    <span className="mt-1 w-full truncate font-body text-[11px] font-extrabold text-[#123d22]">{c.title}</span>
                    <span className="font-body text-[10px] font-bold text-[#7a6a2c]">{c.kind === "weight" ? `₹${tier}` : money(c.sale_price)}</span>
                  </Draggable>
                </div>
              );
            })}
          </BasketTarget>

          <aside className="space-y-3 md:sticky md:top-24">
            <div className="rounded-3xl bg-[#123d22] p-4 text-white">
              <div className="flex items-center justify-between">
                <p className="font-body text-sm font-extrabold">Your basket</p>
                <p className="font-body text-xs font-semibold text-white/70">{picked.length} {picked.length === 1 ? "item" : "items"}</p>
              </div>
              <p aria-live="polite" className="mt-1 font-body text-2xl font-extrabold">
                <span className={pricing ? "animate-pulse opacity-60" : ""}>{money(total)}</span>{" "}
                <span className="text-base font-semibold text-white/60">/ ₹{MIN}</span>
              </p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/15">
                <div className={`h-full rounded-full transition-all duration-500 ${qualifies ? "bg-[#7bc043]" : "bg-[#e8c24a]"}`} style={{ width: `${progress}%` }} />
              </div>
              <p className="mt-2 text-xs font-semibold text-[#f5e08a]">
                {qualifies ? "Your basket is ready!" : quote ? `Just ${money(quote.shortfall)} more` : "Add a vegetable to start"}
              </p>
            </div>

            <div className="rounded-3xl bg-white p-3 ring-1 ring-[#e7dfc6]">
              <ul className="max-h-[42vh] space-y-2 overflow-y-auto pr-1">
                {picked.length === 0 && <li className="py-6 text-center text-sm text-[#6b7a6e]">Your basket is empty.</li>}
                {picked.map((id) => {
                  const c = byId.get(id)!;
                  const s = sel[id];
                  const line = quote?.lines.find((l) => l.product_id === id);
                  return (
                    <li key={id} className="rounded-2xl bg-[#faf6ea] p-2">
                      <div className="flex items-center gap-2">
                        <Photo src={c.image_url} title={c.title} size={36} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-body text-sm font-bold text-[#123d22]">{c.title}</p>
                        </div>
                        <p className="font-body text-sm font-extrabold text-[#123d22]">{line ? money(line.price) : "…"}</p>
                        <button type="button" onClick={() => removeItem(id)} aria-label={`Remove ${c.title}`} className="flex h-6 w-6 items-center justify-center rounded-full text-[#8a968c] hover:bg-white hover:text-red-700">
                          <X size={14} />
                        </button>
                      </div>
                      {c.kind === "weight" ? (
                        <div className="mt-2 flex items-center gap-2">
                          <div className="grid flex-1 grid-cols-2 gap-1 rounded-full bg-white p-0.5 text-[11px] font-bold">
                            <button type="button" onClick={() => patch(id, { mode: "tier" })} className={`rounded-full py-1 ${s.mode === "tier" ? "bg-[#123d22] text-white" : "text-[#123d22]"}`}>₹{tier}</button>
                            <button type="button" onClick={() => patch(id, { mode: "grams" })} className={`rounded-full py-1 ${s.mode === "grams" ? "bg-[#123d22] text-white" : "text-[#123d22]"}`}>Grams</button>
                          </div>
                          {s.mode === "grams" && (
                            <input inputMode="numeric" aria-label={`Grams of ${c.title}`} value={s.grams} onChange={(e) => patch(id, { grams: e.target.value.replace(/\D/g, "") })} placeholder="g" className="w-16 rounded-xl border border-[#e7dfc6] bg-white px-2 py-1 text-sm" />
                          )}
                        </div>
                      ) : (
                        <div className="mt-2 flex items-center justify-between rounded-full bg-white px-1 py-0.5">
                          <button type="button" onClick={() => patch(id, { units: Math.max(1, s.units - 1) })} aria-label={`Fewer ${c.title}`} className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-[#f1ecdb]"><Minus size={13} /></button>
                          <span className="font-body text-sm font-extrabold text-[#123d22]">{s.units}</span>
                          <button type="button" disabled={s.units >= unitCap(c)} onClick={() => patch(id, { units: Math.min(unitCap(c), s.units + 1) })} aria-label={`More ${c.title}`} className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-[#f1ecdb] disabled:opacity-40"><Plus size={13} /></button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {quote && !quote.qualifies && quote.suggestions.length > 0 && (
                <div className="mt-3 rounded-2xl bg-[#fff8dc] p-3 ring-1 ring-[#f0d878]">
                  <p className="font-body text-xs font-extrabold text-[#123d22]">Add more to reach ₹{MIN}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {quote.suggestions.map((s) => {
                      const c = byId.get(s.product_id);
                      return (
                        <button key={s.product_id} type="button" disabled={!c || !!sel[s.product_id]} onClick={() => c && addItem(c)} className="rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-[#123d22] ring-1 ring-[#e7dfc6] disabled:opacity-50">
                          {sel[s.product_id] ? "Added" : `+ ${s.title}`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {note && <p className="mt-3 rounded-2xl bg-amber-50 p-2.5 text-xs text-amber-900">{note}</p>}

              <button type="button" disabled={!qualifies || adding} onClick={() => setReview(true)} className="mt-3 w-full rounded-2xl bg-[#123d22] py-3 font-body text-sm font-extrabold text-white transition active:scale-[0.98] disabled:bg-[#e3e0d2] disabled:text-[#8a8a7a]">
                Review my basket
              </button>
            </div>
          </aside>
        </div>

        <div className="space-y-3">
          <div className="flex items-center gap-2 rounded-full bg-white px-4 py-2.5 ring-1 ring-[#e7dfc6]">
            <Search size={16} className="text-[#8a968c]" aria-hidden="true" />
            <input type="search" aria-label="Search vegetables" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search vegetables" className="w-full bg-transparent font-body text-sm outline-none" />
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
            <div className="grid grid-cols-4 gap-x-2 gap-y-4 sm:grid-cols-6 lg:grid-cols-8">
              {visible.map((c) => (
                <Draggable key={c.id} item={c} onTap={(e) => { const p = tapPoint(e); addItem(c, p.x, p.y); }}>
                  <span className={`relative flex items-center justify-center rounded-full shadow-sm ring-2 transition ${sel[c.id] ? "ring-[#7bc043]" : "ring-white"}`}>
                    <Photo src={c.image_url} title={c.title} size={60} />
                    {sel[c.id] && (
                      <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 animate-[popIn_0.25s_cubic-bezier(0.34,1.56,0.64,1)_1] items-center justify-center rounded-full bg-[#7bc043] text-white motion-reduce:animate-none">
                        <Check size={10} />
                      </span>
                    )}
                  </span>
                  <span className="mt-1 w-full truncate font-body text-[11px] font-bold text-[#123d22]">{c.title}</span>
                  <span className="font-body text-[10px] font-bold text-[#7a6a2c]">{c.kind === "weight" ? `₹${tier}` : money(c.sale_price)}</span>
                </Draggable>
              ))}
            </div>
          )}
        </div>

        <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.34,1.56,0.64,1)" }}>
          {dragging ? (
            <div className="pointer-events-none flex flex-col items-center">
              <div className="scale-110 drop-shadow-[0_12px_18px_rgba(18,61,34,0.35)]">
                <Photo src={dragging.image_url} title={dragging.title} size={72} />
              </div>
              <span className="mt-1 rounded-full bg-[#123d22]/90 px-2 py-0.5 font-body text-[10px] font-extrabold text-white">{dragging.title}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {chips.map((c) => <PlusOne key={c.id} id={c.id} x={c.x} y={c.y} />)}

      {review && quote && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#0d2a18]/50 md:items-center md:p-6" role="dialog" aria-modal="true" aria-label="Review your basket">
          <div className="w-full max-w-md rounded-t-3xl bg-white p-5 md:rounded-3xl">
            <h3 className="font-body text-xl font-extrabold text-[#123d22]">Your basket</h3>
            <ul className="mt-3 max-h-[50vh] divide-y divide-[#f1ecdb] overflow-y-auto">
              {quote.lines.map((l) => (
                <li key={l.product_id} className="flex justify-between gap-3 py-2.5 text-sm">
                  <span className="text-[#2b3a2f]">{l.title}</span>
                  <span className="shrink-0 font-semibold text-[#123d22]">{money(l.price)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-between border-t border-[#f1ecdb] pt-3 font-body text-lg font-extrabold text-[#123d22]">
              <span>Total</span>
              <span>{money(quote.total)}</span>
            </div>
            <p className="mt-1 text-xs text-[#6b7a6e]">Delivery and packing are added at checkout.</p>
            <button type="button" autoFocus disabled={adding} onClick={addToBag} className="mt-5 w-full rounded-2xl bg-[#123d22] py-3 font-body text-sm font-extrabold text-white transition active:scale-[0.98] disabled:bg-[#c9c9bd]">
              {adding ? "Adding to bag…" : "Add to bag"}
            </button>
            <button type="button" onClick={() => setReview(false)} className="mt-2 w-full py-2 text-sm font-semibold text-[#5a6a5e]">Keep building</button>
          </div>
        </div>
      )}
    </section>
  );
}
