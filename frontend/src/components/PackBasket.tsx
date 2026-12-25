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

/* ----------------------------- Constants ----------------------------- */
const MIN = 300;
const TIERS = [30, 40] as const;
const GROUPS = ["Popular", "Everyday Essentials", "Greens", "Roots", "Gourds", "All Vegetables"] as const;
const MAX_QTY = 999;

const money = (v: string | number) => {
  const n = Number(v);
  return `₹${Number.isInteger(n) ? n : n.toFixed(2)}`;
};

function haptic(ms: number) {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try {
      navigator.vibrate(ms);
    } catch {
      /* not supported */
    }
  }
}

/* ----------------------------- Photo ----------------------------- */
function Photo({ src, title, size, lit = false }: { src: string | null; title: string; size: number; lit?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-b from-white/[0.14] to-white/[0.04] ring-1 transition-shadow duration-300 ${
        lit ? "ring-[#d4a84b]/70 shadow-[0_0_18px_rgba(212,168,75,0.35)]" : "ring-white/15 shadow-[0_6px_16px_rgba(0,0,0,0.35)]"
      }`}
      style={{ width: size, height: size }}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={title}
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-[78%] w-[78%] object-contain drop-shadow-[0_6px_10px_rgba(0,0,0,0.45)]"
        />
      ) : (
        <Leaf size={Math.round(size * 0.38)} className="text-emerald-200/70" aria-hidden="true" />
      )}
    </span>
  );
}

/* ----------------------------- Basket graphic ----------------------------- */
function BasketGraphic({ pulse, over, shake }: { pulse: number; over: boolean; shake: boolean }) {
  return (
    <div className={`relative flex w-full items-end justify-center ${shake ? "motion-safe:animate-[shake_0.22s_ease-in-out_1]" : ""}`} aria-hidden="true">
      <svg
        key={pulse}
        viewBox="0 0 200 180"
        className={`h-full max-h-[260px] w-full transition-transform duration-300 ease-out ${over ? "scale-[1.04]" : "scale-100"} ${
          pulse ? "motion-safe:animate-[basketBounce_0.45s_ease-out_1]" : ""
        } drop-shadow-[0_18px_22px_rgba(0,0,0,0.55)]`}
      >
        <defs>
          <linearGradient id="wicker" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#c48a45" />
            <stop offset="1" stopColor="#8a5424" />
          </linearGradient>
          <linearGradient id="rim" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#f0cf78" />
            <stop offset="1" stopColor="#b8862e" />
          </linearGradient>
        </defs>
        <ellipse cx="100" cy="172" rx="78" ry="8" fill="#000" opacity="0.35" />
        <path d="M34 70 L166 70 L149 158 Q146 166 137 166 L63 166 Q54 166 51 158 Z" fill="url(#wicker)" stroke={over ? "#f5d56b" : "#6b4219"} strokeWidth="2" />
        {[0, 1, 2, 3, 4].map((i) => (
          <path key={i} d={`M${40 + i * 3} ${82 + i * 16} L${160 - i * 3} ${82 + i * 16}`} stroke="#5c3714" strokeWidth="3.2" opacity="0.55" />
        ))}
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path key={`v${i}`} d={`M${60 + i * 16} 72 L${63 + i * 15} 164`} stroke="#5c3714" strokeWidth="2" opacity="0.4" />
        ))}
        <path d="M46 66 Q100 22 154 66" fill="none" stroke="url(#rim)" strokeWidth="6" strokeLinecap="round" />
        <rect x="26" y="60" width="148" height="13" rx="6.5" fill="url(#rim)" />
      </svg>
    </div>
  );
}

/* ----------------------------- Draggable vegetable ----------------------------- */
function Veg({
  item,
  tier,
  selected,
  onAdd,
  children,
}: {
  item: CatalogItem;
  tier: number;
  selected: boolean;
  onAdd: (x: number, y: number) => void;
  children: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `item-${item.id}`, data: { item } });
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} style={{ touchAction: "pan-y" }} className={`relative select-none ${isDragging ? "opacity-25" : ""}`} data-selected={selected}>
      {children}
      <span className="sr-only">{`${item.title}, ${item.kind === "weight" ? `₹${tier}` : money(item.sale_price)}`}</span>
      <button
        type="button"
        aria-label={`Add ${item.title}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onAdd(r.left + r.width / 2, r.top + r.height / 2);
        }}
        className={`absolute -right-1 -top-1 flex h-7 w-7 items-center justify-center rounded-full shadow-md transition active:scale-90 ${
          selected ? "bg-[#d4a84b] text-[#0a2414]" : "bg-[#0a2414] text-[#e8c97a] ring-1 ring-[#d4a84b]/60"
        }`}
      >
        {selected ? <Check size={14} strokeWidth={3} /> : <Plus size={14} strokeWidth={2.5} />}
      </button>
    </div>
  );
}

/* ----------------------------- Basket drop target ----------------------------- */
function BasketZone({ children }: { children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: "basket" });
  return (
    <div ref={setNodeRef} className={`relative flex min-h-0 flex-1 flex-col rounded-[24px] transition duration-300 ${isOver ? "bg-[#d4a84b]/[0.08] ring-1 ring-[#d4a84b]/60" : ""}`}>
      {children}
    </div>
  );
}

/* ----------------------------- Pane shell ----------------------------- */
function Pane({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <section className={`relative flex min-h-0 flex-col overflow-hidden rounded-[24px] border border-white/10 bg-[#06170d]/70 backdrop-blur-xl ${className}`}>{children}</section>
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
  const [pulse, setPulse] = useState(0);
  const [shake, setShake] = useState(false);
  const [dragging, setDragging] = useState<CatalogItem | null>(null);
  const [chips, setChips] = useState<{ id: number; x: number; y: number }[]>([]);
  const [announce, setAnnounce] = useState("");
  const navigate = useNavigate();
  const { addPack } = useCart();
  const chipId = useRef(0);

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

  const unitCap = useCallback((c: CatalogItem) => Math.max(1, Math.min(MAX_QTY, Math.floor(c.stock))), []);

  const spawnChip = useCallback((x: number, y: number) => {
    const id = ++chipId.current;
    setChips((c) => [...c, { id, x, y }]);
    window.setTimeout(() => setChips((c) => c.filter((ch) => ch.id !== id)), 750);
  }, []);

  const addItem = useCallback(
    (c: CatalogItem, x: number, y: number) => {
      setSel((s) => {
        if (s[c.id]) {
          if (c.kind === "unit") return { ...s, [c.id]: { ...s[c.id], units: Math.min(unitCap(c), s[c.id].units + 1) } };
          return s;
        }
        return { ...s, [c.id]: { mode: c.kind === "weight" ? "tier" : "units", grams: "", units: 1 } };
      });
      setPulse((p) => p + 1);
      haptic(15);
      spawnChip(x, y);
      setAnnounce(`${c.title} added to basket`);
    },
    [unitCap, spawnChip],
  );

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
    useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } }),
  );

  const onDragStart = (e: DragStartEvent) => {
    setDragging((e.active.data.current?.item as CatalogItem) ?? null);
    haptic(10);
  };

  /* only a drop on the basket adds an item; anywhere else shakes the basket */
  const onDragEnd = (e: DragEndEvent) => {
    const item = e.active.data.current?.item as CatalogItem | undefined;
    if (item) {
      if (e.over?.id === "basket") {
        const rect = e.active.rect.current.translated ?? e.active.rect.current.initial;
        addItem(item, rect ? rect.left + rect.width / 2 : window.innerWidth / 2, rect ? rect.top : window.innerHeight / 2);
      } else {
        setShake(true);
        window.setTimeout(() => setShake(false), 220);
      }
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
          return s.mode === "tier" ? { product_id: id, mode: "tier" } : { product_id: id, mode: "grams", grams: Number(s.grams) || 0 };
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
          setNote(typeof detail === "string" ? detail : "We couldn't price your basket.");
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

  /* ---------- panes ---------- */

  const basketPane = (
    <Pane className="min-h-0 flex-[4] lg:h-full lg:flex-none">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-70 [background-image:radial-gradient(1px_1px_at_12%_18%,rgba(255,255,255,0.7),transparent),radial-gradient(1px_1px_at_72%_12%,rgba(255,255,255,0.55),transparent),radial-gradient(1.5px_1.5px_at_86%_64%,rgba(232,201,122,0.7),transparent),radial-gradient(1px_1px_at_30%_82%,rgba(255,255,255,0.5),transparent)]" />
      <div className="relative flex items-center justify-between px-5 pt-5">
        <p className="font-body text-[11px] font-semibold uppercase tracking-[0.28em] text-[#e8c97a]">Your basket</p>
        <p className="font-body text-xs text-white/55">{picked.length} {picked.length === 1 ? "item" : "items"}</p>
      </div>

      <div className="relative px-5 pt-3">
        <p className="font-body text-2xl font-semibold text-white lg:text-4xl">
          <span className={`transition-opacity ${pricing ? "opacity-50" : ""}`}>{money(total)}</span>
          <span className="ml-2 text-sm font-normal text-white/50">/ ₹{MIN}</span>
        </p>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
          <div className={`h-full rounded-full transition-all duration-700 ease-out ${qualifies ? "bg-[#e8c97a]" : "bg-[#d4a84b]/80"}`} style={{ width: `${progress}%` }} />
        </div>
        <p className="mt-2.5 font-body text-xs text-white/65">
          {qualifies ? "Your basket is ready." : quote ? `Add ${money(quote.shortfall)} more to reach ₹${MIN}.` : "Add a vegetable to begin."}
        </p>
      </div>

      <BasketZone>
        <div className="relative mt-2 flex min-h-[110px] flex-1 flex-col items-center justify-end px-5">
          {/* Items gathering in the basket */}
          {picked.length > 0 && (
            <div className="absolute inset-x-5 top-2 flex flex-wrap justify-center gap-1.5">
              {picked.slice(0, 12).map((id) => {
                const c = byId.get(id)!;
                return <Photo key={id} src={c.image_url} title={c.title} size={30} lit />;
              })}
              {picked.length > 12 && (
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 font-body text-[10px] font-semibold text-white">+{picked.length - 12}</span>
              )}
            </div>
          )}
          <div className="relative h-[120px] w-full max-w-[200px] lg:h-[230px] lg:max-w-[280px]">
            <BasketGraphic pulse={pulse} over={false} shake={shake} />
          </div>
          <p className="mb-3 mt-1 font-body text-[11px] text-white/45">Drag a vegetable here, or tap +</p>
        </div>
      </BasketZone>

      <div className="relative px-5 pb-4">
        <button
          type="button"
          disabled={!qualifies || adding}
          onClick={() => setReview(true)}
          className="w-full rounded-full bg-[#d4a84b] py-3 font-body text-sm font-semibold text-[#0a2414] shadow-[0_6px_18px_rgba(212,168,75,0.3)] transition-all duration-300 hover:bg-[#e8c97a] active:scale-[0.98] disabled:bg-white/10 disabled:text-white/35 disabled:shadow-none"
        >
          Review basket
        </button>
      </div>
    </Pane>
  );

  const productsPane = (
    <Pane className="min-h-0 flex-[3] lg:h-1/2 lg:flex-none">
      <div className="flex flex-col gap-2 border-b border-white/10 px-3 pb-2 pt-3">
        <div className="flex items-center justify-between">
          <p className="font-body text-xs font-semibold uppercase tracking-[0.22em] text-white/70">Vegetables</p>
          <div role="group" aria-label="Price per vegetable" className="inline-flex rounded-full border border-white/10 bg-white/[0.06] p-0.5">
            {TIERS.map((t) => (
              <button key={t} type="button" onClick={() => setTier(t)} aria-pressed={tier === t} className={`rounded-full px-3 py-1 font-body text-[11px] font-semibold transition ${tier === t ? "bg-[#d4a84b] text-[#0a2414]" : "text-white/70"}`}>
                ₹{t}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3.5 py-2">
          <Search size={14} className="text-white/50" aria-hidden="true" />
          <input type="search" aria-label="Search vegetables" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search vegetables" className="w-full bg-transparent font-body text-sm text-white placeholder:text-white/40 outline-none" />
        </div>
        <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {GROUPS.map((g) => (
            <button key={g} type="button" onClick={() => setGroup(g)} aria-pressed={group === g} className={`shrink-0 rounded-full px-3 py-1 font-body text-[11px] font-semibold transition ${group === g ? "bg-[#d4a84b] text-[#0a2414]" : "border border-white/10 bg-white/[0.06] text-white/75"}`}>
              {g}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {loadFailed && (
          <div className="mb-3 rounded-2xl bg-red-500/15 p-3 font-body text-xs text-red-100">
            We couldn't load vegetables.{" "}
            <button type="button" onClick={() => setReloadKey((k) => k + 1)} className="font-semibold underline">Try again</button>
          </div>
        )}
        {loading && <p className="font-body text-sm text-white/50">Loading vegetables…</p>}
        {!loading && !loadFailed && visible.length === 0 && (
          <p className="rounded-2xl border border-white/10 p-4 text-center font-body text-sm text-white/55">Nothing here yet. Try another tab or search.</p>
        )}
        {!loading && !loadFailed && visible.length > 0 && (
          <div className="grid grid-cols-4 gap-x-2 gap-y-3 sm:grid-cols-5 lg:grid-cols-4">
            {visible.map((c) => (
              <Veg key={c.id} item={c} tier={tier} selected={!!sel[c.id]} onAdd={(x, y) => addItem(c, x, y)}>
                <div className="flex flex-col items-center gap-1.5 text-center">
                  <Photo src={c.image_url} title={c.title} size={46} lit={!!sel[c.id]} />
                  <span className="w-full truncate font-body text-[11px] font-medium text-white">{c.title}</span>
                  <span className="font-body text-[10px] font-semibold text-[#e8c97a]">{c.kind === "weight" ? `₹${tier}` : money(c.sale_price)}</span>
                </div>
              </Veg>
            ))}
          </div>
        )}
      </div>
    </Pane>
  );

  const ingredientsPane = (
    <Pane className="min-h-0 flex-[3] lg:h-1/2 lg:flex-none">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
        <p className="font-body text-xs font-semibold uppercase tracking-[0.22em] text-white/70">Ingredients</p>
        <p className="font-body text-xs text-white/50">{picked.length} selected</p>
      </div>

      <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-2">
        {picked.length === 0 && <li className="py-8 text-center font-body text-sm text-white/45">Add vegetables and they will appear here.</li>}
        {picked.map((id) => {
          const c = byId.get(id)!;
          const s = sel[id];
          const line = quote?.lines.find((l) => l.product_id === id);
          return (
            <li key={id} className="rounded-2xl border border-white/[0.06] bg-black/20 p-2.5">
              <div className="flex items-center gap-2.5">
                <Photo src={c.image_url} title={c.title} size={34} />
                <p className="min-w-0 flex-1 truncate font-body text-sm font-medium text-white">{c.title}</p>
                <p className="font-body text-sm font-semibold text-[#e8c97a]">{line ? money(line.price) : "…"}</p>
                <button type="button" onClick={() => removeItem(id)} aria-label={`Remove ${c.title}`} className="flex h-6 w-6 items-center justify-center rounded-full text-white/45 transition hover:bg-white/10 hover:text-white">
                  <X size={13} />
                </button>
              </div>

              {c.kind === "weight" ? (
                <div className="mt-2 flex items-center gap-2">
                  <div role="group" aria-label={`Price mode for ${c.title}`} className="grid flex-1 grid-cols-2 gap-1 rounded-full bg-white/[0.06] p-0.5 font-body text-[11px] font-semibold">
                    <button type="button" aria-pressed={s.mode === "tier"} onClick={() => patch(id, { mode: "tier" })} className={`rounded-full py-1 transition ${s.mode === "tier" ? "bg-[#d4a84b] text-[#0a2414]" : "text-white/70"}`}>₹{tier}</button>
                    <button type="button" aria-pressed={s.mode === "grams"} onClick={() => patch(id, { mode: "grams" })} className={`rounded-full py-1 transition ${s.mode === "grams" ? "bg-[#d4a84b] text-[#0a2414]" : "text-white/70"}`}>Grams</button>
                  </div>
                  {s.mode === "grams" && (
                    <input inputMode="numeric" aria-label={`Grams of ${c.title}`} value={s.grams} onChange={(e) => patch(id, { grams: e.target.value.replace(/\D/g, "") })} placeholder="g" className="w-16 rounded-xl border border-white/10 bg-black/30 px-2 py-1 font-body text-xs text-white outline-none focus:border-[#d4a84b]/60" />
                  )}
                </div>
              ) : (
                <div className="mt-2 flex items-center justify-between rounded-full bg-white/[0.06] px-1 py-0.5">
                  <button type="button" onClick={() => patch(id, { units: Math.max(1, s.units - 1) })} aria-label={`Fewer ${c.title}`} className="flex h-7 w-7 items-center justify-center rounded-full text-white transition hover:bg-white/10"><Minus size={13} /></button>
                  <span className="font-body text-sm font-semibold text-white">{s.units}</span>
                  <button type="button" disabled={s.units >= unitCap(c)} onClick={() => patch(id, { units: Math.min(unitCap(c), s.units + 1) })} aria-label={`More ${c.title}`} className="flex h-7 w-7 items-center justify-center rounded-full text-white transition hover:bg-white/10 disabled:opacity-35"><Plus size={13} /></button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="space-y-2 border-t border-white/10 px-4 py-2.5">
        {quote && !quote.qualifies && quote.suggestions.length > 0 && (
          <div>
            <p className="font-body text-xs text-white/60">Add to reach ₹{MIN}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {quote.suggestions.map((s) => {
                const c = byId.get(s.product_id);
                return (
                  <button key={s.product_id} type="button" disabled={!c || !!sel[s.product_id]} onClick={() => c && addItem(c, window.innerWidth / 2, window.innerHeight / 2)} className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 font-body text-[11px] text-white transition hover:bg-white/10 disabled:opacity-40">
                    {sel[s.product_id] ? "Added" : `+ ${s.title}`}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {note && <p className="rounded-xl bg-red-500/15 p-2.5 font-body text-xs text-red-100">{note}</p>}
      </div>
    </Pane>
  );

  return (
    <section className="relative isolate overflow-hidden rounded-[28px] bg-[radial-gradient(120%_80%_at_50%_0%,#0f4a28_0%,#06200f_55%,#020c06_100%)] p-3 text-white ring-1 ring-white/10 sm:p-5">
      <p className="sr-only" aria-live="polite">{announce}</p>

      <header className="hidden px-2 pb-3 pt-1 text-center sm:block">
        <p className="font-body text-[11px] font-semibold uppercase tracking-[0.3em] text-[#e8c97a]">Build your own basket</p>
        <h2 className="mt-1.5 font-body text-2xl font-semibold tracking-tight text-white sm:text-3xl">Pick fresh. Mix your way.</h2>
        <p className="mt-1 font-body text-xs text-white/60">Minimum basket ₹{MIN}. Drag a vegetable into the basket, or tap +.</p>
      </header>

      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={onDragCancel}>
        {/* Desktop: basket on the left, full height. Products and ingredients stacked on the right.
            Phones: the same three panes, one after another. */}
        <div className="flex h-[calc(100dvh-10.5rem)] min-h-[540px] flex-col gap-2 lg:grid lg:h-[calc(100vh-14rem)] lg:min-h-[640px] lg:grid-cols-2 lg:gap-3">
          {basketPane}
          <div className="flex min-h-0 flex-[6] flex-col gap-2 lg:h-full lg:flex-none lg:gap-3">
            {productsPane}
            {ingredientsPane}
          </div>
        </div>
      </DndContext>

      {/* Drag preview and +1 */}
      <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.2,0.8,0.2,1)" }}>
        {dragging ? (
          <div className="pointer-events-none flex flex-col items-center gap-1.5 drop-shadow-[0_16px_24px_rgba(0,0,0,0.55)]">
            <Photo src={dragging.image_url} title={dragging.title} size={76} lit />
            <span className="rounded-full border border-white/10 bg-[#06170d]/90 px-2.5 py-0.5 font-body text-[11px] font-semibold text-white">{dragging.title}</span>
          </div>
        ) : null}
      </DragOverlay>

      {chips.map((c) => (
        <span key={c.id} style={{ left: c.x, top: c.y }} className="pointer-events-none fixed z-[70] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#d4a84b] px-2.5 py-0.5 font-body text-xs font-semibold text-[#0a2414] shadow-lg motion-safe:animate-[floatUp_0.75s_ease-out_1]" aria-hidden="true">
          +1
        </span>
      ))}

      {review && quote && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-sm md:items-center md:p-6" role="dialog" aria-modal="true" aria-label="Review your basket">
          <div className="w-full max-w-md rounded-t-3xl border border-white/10 bg-[#071e11] p-6 text-white md:rounded-3xl">
            <h3 className="font-body text-xl font-semibold">Your basket</h3>
            <ul className="mt-4 max-h-[45vh] divide-y divide-white/10 overflow-y-auto">
              {quote.lines.map((l) => (
                <li key={l.product_id} className="flex justify-between gap-3 py-2.5 font-body text-sm">
                  <span className="text-white/85">{l.title}</span>
                  <span className="font-semibold text-[#e8c97a]">{money(l.price)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-between border-t border-white/10 pt-3 font-body text-lg font-semibold">
              <span>Total</span>
              <span className="text-[#e8c97a]">{money(quote.total)}</span>
            </div>
            <p className="mt-1 font-body text-xs text-white/50">Delivery and packing are added at checkout.</p>
            <button type="button" autoFocus disabled={adding} onClick={addToBag} className="mt-6 w-full rounded-full bg-[#d4a84b] py-3 font-body text-sm font-semibold text-[#0a2414] transition hover:bg-[#e8c97a] disabled:opacity-50">
              {adding ? "Adding to bag…" : "Add to bag"}
            </button>
            <button type="button" onClick={() => setReview(false)} className="mt-2 w-full py-2 font-body text-sm text-white/60 hover:text-white">Keep building</button>
          </div>
        </div>
      )}
    </section>
  );
}
