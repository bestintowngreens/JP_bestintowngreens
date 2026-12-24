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
const ORBIT_COUNT = 6;
const MAX_QTY = 999;

// Positions of the orbiting vegetables, as percentages of the stage.
const ORBIT_SLOTS = [
  { left: "16%", top: "22%" },
  { left: "50%", top: "12%" },
  { left: "84%", top: "24%" },
  { left: "82%", top: "72%" },
  { left: "50%", top: "86%" },
  { left: "18%", top: "72%" },
];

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
// Round catalogue photo. Shows a leaf when a product has no photo or the photo fails to load.
function Photo({ src, title, size, lit = false }: { src: string | null; title: string; size: number; lit?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-b from-white/[0.14] to-white/[0.04] ring-1 transition-shadow duration-300 ${
        lit ? "ring-[#d4a84b]/70 shadow-[0_0_22px_rgba(212,168,75,0.35)]" : "ring-white/15 shadow-[0_6px_18px_rgba(0,0,0,0.35)]"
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

/* ----------------------------- Basket ----------------------------- */
function Basket({ pulse, over, shake }: { pulse: number; over: boolean; shake: boolean }) {
  return (
    <div className={`relative flex h-full w-full items-end justify-center ${shake ? "motion-safe:animate-[shake_0.22s_ease-in-out_1]" : ""}`} aria-hidden="true">
      <svg
        key={pulse}
        viewBox="0 0 200 180"
        className={`h-[88%] w-[88%] transition-transform duration-300 ease-out ${over ? "scale-[1.05]" : "scale-100"} ${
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

/* ----------------------------- Vegetable (draggable) ----------------------------- */
function Vegetable({
  item,
  tier,
  selected,
  onTap,
  orbit = false,
}: {
  item: CatalogItem;
  tier: number;
  selected: boolean;
  onTap: (x: number, y: number) => void;
  orbit?: boolean;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `item-${item.id}`, data: { item } });
  const size = orbit ? 68 : 56;
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onTap(r.left + r.width / 2, r.top + r.height / 2);
      }}
      {...listeners}
      {...attributes}
      aria-pressed={selected}
      aria-label={`${item.title}, ${item.kind === "weight" ? `₹${tier}` : money(item.sale_price)}`}
      style={{ touchAction: "pan-y" }}
      className={`flex select-none flex-col items-center gap-1.5 text-center transition-all duration-300 ${
        isDragging ? "scale-90 opacity-25" : "active:scale-95"
      }`}
    >
      <span className="relative">
        <Photo src={item.image_url} title={item.title} size={size} lit={selected} />
        {selected && (
          <span className="absolute -right-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#d4a84b] text-[#0a2414] shadow-md motion-safe:animate-[popIn_0.25s_ease-out_1]">
            <Check size={12} strokeWidth={3} />
          </span>
        )}
      </span>
      <span className="max-w-[92px] rounded-full border border-white/10 bg-[#06170d]/75 px-2.5 py-1 backdrop-blur-md">
        <span className="block truncate font-body text-[11px] font-semibold leading-tight text-white">{item.title}</span>
        <span className="block font-body text-[10px] font-semibold text-[#e8c97a]">
          {item.kind === "weight" ? `₹${tier}` : money(item.sale_price)}
        </span>
      </span>
    </button>
  );
}

/* ----------------------------- Drop target ----------------------------- */
function DropZone({ children }: { children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: "basket" });
  return (
    <div ref={setNodeRef} className="relative flex flex-col items-center justify-center">
      <div className={`absolute inset-0 rounded-full transition duration-300 ${isOver ? "bg-[#d4a84b]/10 ring-1 ring-[#d4a84b]/60" : ""}`} aria-hidden="true" />
      {children}
    </div>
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

  const orbitItems = useMemo(() => visible.slice(0, ORBIT_COUNT), [visible]);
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

  /* pointer for mouse; touch needs a short hold so a swipe still scrolls the page */
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } }),
  );

  const onDragStart = (e: DragStartEvent) => {
    setDragging((e.active.data.current?.item as CatalogItem) ?? null);
    haptic(10);
  };

  /* only a drop on the basket adds an item; anywhere else gives a small shake */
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
          return s.mode === "tier"
            ? { product_id: id, mode: "tier" }
            : { product_id: id, mode: "grams", grams: Number(s.grams) || 0 };
        }
        return { product_id: id, mode: "units", units: s.units };
      }),
    [picked, byId, sel],
  );

  /* quote: debounced, and late responses are ignored */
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
      const res = await api.post<{ combo_id: string }>("/custom-pack/create", {
        tier_price: tier,
        selections: selectionsPayload(),
      });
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

  return (
    <section className="relative isolate overflow-hidden rounded-[28px] bg-[radial-gradient(120%_80%_at_50%_0%,#0f4a28_0%,#06200f_55%,#020c06_100%)] p-5 text-white ring-1 ring-white/10 sm:p-8">
      {/* Quiet star field and light, decorative only */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 opacity-70 [background-image:radial-gradient(1px_1px_at_12%_18%,rgba(255,255,255,0.7),transparent),radial-gradient(1px_1px_at_72%_12%,rgba(255,255,255,0.55),transparent),radial-gradient(1.5px_1.5px_at_86%_64%,rgba(232,201,122,0.7),transparent),radial-gradient(1px_1px_at_30%_82%,rgba(255,255,255,0.5),transparent),radial-gradient(1px_1px_at_54%_40%,rgba(255,255,255,0.45),transparent)]"
      />

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      {/* Header */}
      <header className="text-center">
        <p className="font-body text-[11px] font-semibold uppercase tracking-[0.3em] text-[#e8c97a]">Build your own basket</p>
        <h2 className="mt-2 font-body text-2xl font-semibold tracking-tight text-white sm:text-3xl">Pick fresh. Mix your way.</h2>
        <p className="mt-1.5 font-body text-xs text-white/60">Minimum basket ₹{MIN}</p>
      </header>

      {/* Tier */}
      <div className="mt-5 flex justify-center">
        <div role="group" aria-label="Price per vegetable" className="inline-flex rounded-full border border-white/10 bg-white/[0.06] p-1 backdrop-blur-md">
          {TIERS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTier(t)}
              aria-pressed={tier === t}
              className={`rounded-full px-5 py-1.5 font-body text-xs font-semibold transition-all duration-300 ${
                tier === t ? "bg-[#d4a84b] text-[#0a2414] shadow-[0_4px_14px_rgba(212,168,75,0.35)]" : "text-white/75 hover:text-white"
              }`}
            >
              ₹{t} each
            </button>
          ))}
        </div>
      </div>

      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={onDragCancel}>
        {/* Arena */}
        <div className="mt-7 grid items-center gap-7 lg:grid-cols-[1fr_300px]">
          {/* Orbit */}
          <div className="relative aspect-[4/3] min-h-[320px] w-full">
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 400 300" fill="none">
              <defs>
                <linearGradient id="orbitGold" x1="0" y1="0" x2="400" y2="300" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#e8c97a" stopOpacity="0.1" />
                  <stop offset="0.5" stopColor="#e8c97a" stopOpacity="0.75" />
                  <stop offset="1" stopColor="#e8c97a" stopOpacity="0.1" />
                </linearGradient>
              </defs>
              <ellipse cx="200" cy="150" rx="185" ry="112" stroke="url(#orbitGold)" strokeWidth="1.2" />
              <ellipse cx="200" cy="150" rx="128" ry="78" stroke="url(#orbitGold)" strokeWidth="0.8" strokeDasharray="3 6" opacity="0.6" />
            </svg>

            <div className="absolute left-1/2 top-1/2 h-[46%] w-[46%] -translate-x-1/2 -translate-y-1/2">
              <DropZone>
                <div className="relative h-full w-full">
                  <Basket pulse={pulse} over={false} shake={shake} />
                </div>
                {picked.length > 0 && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full border border-[#d4a84b]/50 bg-[#06170d]/90 px-3 py-0.5 font-body text-[11px] font-semibold text-[#e8c97a]">
                    {picked.length} {picked.length === 1 ? "item" : "items"}
                  </span>
                )}
              </DropZone>
            </div>

            {orbitItems.map((c, i) => (
              <div
                key={c.id}
                className="absolute -translate-x-1/2 -translate-y-1/2 motion-safe:animate-[floatSlow_5s_ease-in-out_infinite]"
                style={{ left: ORBIT_SLOTS[i].left, top: ORBIT_SLOTS[i].top, animationDelay: `${i * 0.6}s` }}
              >
                <Vegetable item={c} tier={tier} selected={!!sel[c.id]} orbit onTap={(x, y) => addItem(c, x, y)} />
              </div>
            ))}
          </div>

          {/* Summary */}
          <aside className="space-y-4">
            <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-5 backdrop-blur-xl">
              <div className="flex items-baseline justify-between">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-white/60">Your basket</p>
                <p className="font-body text-xs text-white/50">{picked.length} {picked.length === 1 ? "item" : "items"}</p>
              </div>
              <p className="mt-2 font-body text-3xl font-semibold text-white">
                <span className={pricing ? "opacity-50 transition-opacity" : "transition-opacity"}>{money(total)}</span>
                <span className="ml-1.5 text-sm font-normal text-white/50">/ ₹{MIN}</span>
              </p>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full rounded-full transition-all duration-700 ease-out ${qualifies ? "bg-[#e8c97a]" : "bg-[#d4a84b]/80"}`}
                  style={{ width: `${progress}%` }}
                />
              </div>
              <p className="mt-2.5 font-body text-xs text-white/65">
                {qualifies
                  ? "Your basket is ready."
                  : quote
                  ? `Add ${money(quote.shortfall)} more to reach ₹${MIN}.`
                  : "Add a vegetable to begin."}
              </p>
              <button
                type="button"
                disabled={!qualifies || adding}
                onClick={() => setReview(true)}
                className="mt-4 w-full rounded-full bg-[#d4a84b] py-3 font-body text-sm font-semibold text-[#0a2414] shadow-[0_6px_18px_rgba(212,168,75,0.3)] transition-all duration-300 hover:bg-[#e8c97a] active:scale-[0.98] disabled:bg-white/10 disabled:text-white/35 disabled:shadow-none"
              >
                Review basket
              </button>
            </div>

            {/* Selected items */}
            <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur-xl">
              <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {picked.length === 0 && <li className="py-6 text-center font-body text-sm text-white/45">Tap or drag a vegetable to add it.</li>}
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
                        <button
                          type="button"
                          onClick={() => removeItem(id)}
                          aria-label={`Remove ${c.title}`}
                          className="flex h-6 w-6 items-center justify-center rounded-full text-white/45 transition hover:bg-white/10 hover:text-white"
                        >
                          <X size={13} />
                        </button>
                      </div>

                      {c.kind === "weight" ? (
                        <div className="mt-2 flex items-center gap-2">
                          <div role="group" aria-label={`Price mode for ${c.title}`} className="grid flex-1 grid-cols-2 gap-1 rounded-full bg-white/[0.06] p-0.5 font-body text-[11px] font-semibold">
                            <button type="button" aria-pressed={s.mode === "tier"} onClick={() => patch(id, { mode: "tier" })} className={`rounded-full py-1 transition ${s.mode === "tier" ? "bg-[#d4a84b] text-[#0a2414]" : "text-white/70"}`}>
                              ₹{tier}
                            </button>
                            <button type="button" aria-pressed={s.mode === "grams"} onClick={() => patch(id, { mode: "grams" })} className={`rounded-full py-1 transition ${s.mode === "grams" ? "bg-[#d4a84b] text-[#0a2414]" : "text-white/70"}`}>
                              Grams
                            </button>
                          </div>
                          {s.mode === "grams" && (
                            <input
                              inputMode="numeric"
                              aria-label={`Grams of ${c.title}`}
                              value={s.grams}
                              onChange={(e) => patch(id, { grams: e.target.value.replace(/\D/g, "") })}
                              placeholder="g"
                              className="w-16 rounded-xl border border-white/10 bg-black/30 px-2 py-1 font-body text-xs text-white outline-none focus:border-[#d4a84b]/60"
                            />
                          )}
                        </div>
                      ) : (
                        <div className="mt-2 flex items-center justify-between rounded-full bg-white/[0.06] px-1 py-0.5">
                          <button type="button" onClick={() => patch(id, { units: Math.max(1, s.units - 1) })} aria-label={`Fewer ${c.title}`} className="flex h-7 w-7 items-center justify-center rounded-full text-white transition hover:bg-white/10">
                            <Minus size={13} />
                          </button>
                          <span className="font-body text-sm font-semibold text-white">{s.units}</span>
                          <button type="button" disabled={s.units >= unitCap(c)} onClick={() => patch(id, { units: Math.min(unitCap(c), s.units + 1) })} aria-label={`More ${c.title}`} className="flex h-7 w-7 items-center justify-center rounded-full text-white transition hover:bg-white/10 disabled:opacity-35">
                            <Plus size={13} />
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {quote && !quote.qualifies && quote.suggestions.length > 0 && (
                <div className="mt-3 border-t border-white/[0.08] pt-3">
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

              {note && <p className="mt-3 rounded-xl bg-red-500/15 p-2.5 font-body text-xs text-red-100">{note}</p>}
            </div>
          </aside>
        </div>

        {/* Catalogue */}
        <div className="mt-8 space-y-4">
          <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-4 py-2.5 backdrop-blur-md">
            <Search size={15} className="text-white/50" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search vegetables"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search vegetables"
              className="w-full bg-transparent font-body text-sm text-white placeholder:text-white/40 outline-none"
            />
          </div>

          <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:-mx-8 sm:px-8">
            {GROUPS.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGroup(g)}
                aria-pressed={group === g}
                className={`shrink-0 rounded-full px-3.5 py-1.5 font-body text-xs font-semibold transition-all duration-300 ${
                  group === g ? "bg-[#d4a84b] text-[#0a2414]" : "border border-white/10 bg-white/[0.06] text-white/75 hover:text-white"
                }`}
              >
                {g}
              </button>
            ))}
          </div>

          {loadFailed && (
            <div className="rounded-2xl bg-red-500/15 p-4 font-body text-sm text-red-100">
              We couldn't load vegetables.{" "}
              <button type="button" onClick={() => setReloadKey((k) => k + 1)} className="font-semibold underline">
                Try again
              </button>
            </div>
          )}
          {!loading && !loadFailed && visible.length === 0 && (
            <p className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-center font-body text-sm text-white/55">Nothing here yet. Try another tab or search.</p>
          )}
          {loading ? (
            <p className="font-body text-sm text-white/50">Loading vegetables…</p>
          ) : (
            <div className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 lg:grid-cols-6">
              {visible.map((c) => (
                <div key={c.id} className="flex justify-center">
                  <Vegetable item={c} tier={tier} selected={!!sel[c.id]} onTap={(x, y) => addItem(c, x, y)} />
                </div>
              ))}
            </div>
          )}
        </div>

        <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.2,0.8,0.2,1)" }}>
          {dragging ? (
            <div className="pointer-events-none flex flex-col items-center gap-1.5 drop-shadow-[0_16px_24px_rgba(0,0,0,0.55)]">
              <Photo src={dragging.image_url} title={dragging.title} size={76} lit />
              <span className="rounded-full border border-white/10 bg-[#06170d]/90 px-2.5 py-0.5 font-body text-[11px] font-semibold text-white">{dragging.title}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* +1 */}
      {chips.map((c) => (
        <span
          key={c.id}
          style={{ left: c.x, top: c.y }}
          className="pointer-events-none fixed z-[70] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#d4a84b] px-2.5 py-0.5 font-body text-xs font-semibold text-[#0a2414] shadow-lg motion-safe:animate-[floatUp_0.75s_ease-out_1]"
          aria-hidden="true"
        >
          +1
        </span>
      ))}

      {/* Review */}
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
            <button type="button" onClick={() => setReview(false)} className="mt-2 w-full py-2 font-body text-sm text-white/60 hover:text-white">
              Keep building
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
