import { useEffect, useMemo, useState } from "react";
import { Copy, ImagePlus, Pencil, Trash2 } from "lucide-react";
import { useToast } from "../../components/admin/Toast";
import { adminApi } from "../../lib/adminApi";
import { friendlyError } from "../../lib/errorMessage";

interface Product {
  id: string;
  title: string;
  sale_price: number;
  unit_label: string | null;
  pack_size: string | null;
  stock_remaining: number;
  rate_per_kg: number | null;
  market_rate_per_kg: number | null;
}

interface ComboItem {
  product_id: string;
  grams: number;
  weight: number;
  min_grams: number;
  max_grams: number;
  is_locked: boolean;
  is_free: boolean;
  product: Product | null;
}

interface Combo {
  image_url?: string | null;
  id: string;
  name: string;
  price: number;
  is_active: boolean;
  sort_order: number;
  discount_pct: number;
  free_herbs: boolean;
  contents_value: number;
  priced_value: number;
  suggested_price: number;
  items: ComboItem[];
}

type FreeKey = "coriander" | "curry" | "mint";
type Discount = "0" | "2" | "3" | "5";

interface Line {
  product_id: string;
  grams: string;
}

interface Form {
  id: string | null;
  name: string;
  price: string;
  sort_order: string;
  is_active: boolean;
  discount: Discount;
  vegs: Line[];
  freebies: Record<FreeKey, boolean>;
  freeGrams: string;
}

const MAX_VEG = 15;
const MAX_TOTAL = 18;
const MAX_FREE = 3;
const GRAM_STEP = 50;
const MAX_GRAMS = 50000;
const DEFAULT_FREE_GRAMS = "50";
const TOLERANCE_RS = 10;
const WEIGHT = 2;
const inputClass = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const rupees = (n: number) => `₹${Math.round(n)}`;

const FREEBIES: { key: FreeKey; label: string; match: RegExp }[] = [
  { key: "coriander", label: "Coriander leaves", match: /coriander/i },
  { key: "curry", label: "Curry leaves", match: /curry\s*leaves/i },
  { key: "mint", label: "Mint", match: /\bmint\b/i },
];
const freebieDef = (key: FreeKey) => FREEBIES.find((f) => f.key === key)!;
const EMPTY_FREEBIES: Record<FreeKey, boolean> = { coriander: false, curry: false, mint: false };

function emptyForm(): Form {
  return {
    id: null,
    name: "",
    price: "",
    sort_order: "0",
    is_active: false,
    discount: "0",
    vegs: [],
    freebies: { ...EMPTY_FREEBIES },
    freeGrams: DEFAULT_FREE_GRAMS,
  };
}

const LAST_KEY = "adminCombos:lastId";
function readLast(): string | null {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}
function writeLast(id: string) {
  try {
    localStorage.setItem(LAST_KEY, id);
  } catch {
    /* private mode: just don't remember */
  }
}

interface SplitItem {
  rate: number;
  weight: number;
  min: number;
  max: number;
}

function clampToStep(g: number, min: number, max: number) {
  const rounded = Math.round(g / GRAM_STEP) * GRAM_STEP;
  return Math.min(max, Math.max(min, rounded));
}

// Splits a budget across products in proportion to their weights, then nudges
// amounts in 50 g steps so the total lands as close to the budget as possible.
export function splitToBudget(items: SplitItem[], budget: number): number[] {
  const grams = items.map(() => 0);
  const pinned = items.map(() => false);
  for (let pass = 0; pass <= items.length; pass++) {
    const open = items.map((_, i) => i).filter((i) => !pinned[i]);
    if (open.length === 0) break;
    const spent = items.reduce((s, it, i) => (pinned[i] ? s + (grams[i] / 1000) * it.rate : s), 0);
    const left = Math.max(0, budget - spent);
    const wsum = open.reduce((s, i) => s + items[i].weight, 0);
    let pinnedThisPass = false;
    for (const i of open) {
      const it = items[i];
      const g = ((left * it.weight) / wsum / it.rate) * 1000;
      grams[i] = g;
      if (g < it.min) {
        grams[i] = it.min;
        pinned[i] = true;
        pinnedThisPass = true;
      } else if (g > it.max) {
        grams[i] = it.max;
        pinned[i] = true;
        pinnedThisPass = true;
      }
    }
    if (!pinnedThisPass) break;
  }

  const out = items.map((it, i) => clampToStep(grams[i], it.min, it.max));
  const cost = (g: number[]) => items.reduce((s, it, i) => s + (g[i] / 1000) * it.rate, 0);
  for (let k = 0; k < 500; k++) {
    const gap = cost(out) - budget;
    if (Math.abs(gap) < 1) break;
    const dir = gap > 0 ? -1 : 1;
    let best = -1;
    let bestAbs = Math.abs(gap);
    items.forEach((it, i) => {
      const next = out[i] + dir * GRAM_STEP;
      if (next < it.min || next > it.max || next <= 0) return;
      const after = Math.abs(gap + dir * (GRAM_STEP / 1000) * it.rate);
      if (after < bestAbs - 1e-9) {
        bestAbs = after;
        best = i;
      }
    });
    if (best < 0) break;
    out[best] += dir * GRAM_STEP;
  }
  return out;
}

// Splits a whole-rupee price across items in proportion to their values, so the parts add up exactly.
export function allocateToPrice(values: number[], price: number): number[] {
  const total = Math.max(0, Math.round(price));
  const sum = values.reduce((acc, v) => acc + v, 0);
  if (sum <= 0 || total === 0) return values.map(() => 0);
  const exact = values.map((v) => (total * v) / sum);
  const out = exact.map((x) => Math.floor(x));
  let left = total - out.reduce((acc, x) => acc + x, 0);
  const order = exact.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; left > 0 && k < order.length; k++) {
    out[order[k].i] += 1;
    left--;
  }
  return out;
}

// Auto-scale: amounts for the vegetables, in grams, so their individual value
// adds up to the combo price. Products with no pack size keep what they had.
function autoScale(lines: Line[], price: number, byId: Map<string, Product>): string[] {
  const out = lines.map((l) => l.grams);
  if (price <= 0) return out;
  const idx: number[] = [];
  const items: SplitItem[] = [];
  lines.forEach((l, i) => {
    const p = l.product_id ? byId.get(l.product_id) : undefined;
    if (p?.rate_per_kg) {
      idx.push(i);
      items.push({ rate: p.rate_per_kg, weight: WEIGHT, min: 0, max: MAX_GRAMS });
    }
  });
  if (items.length === 0) return out;
  const grams = splitToBudget(items, price);
  idx.forEach((lineIndex, k) => {
    out[lineIndex] = String(grams[k]);
  });
  return out;
}

function fitLine(priced: number, price: number) {
  if (price <= 0 || priced <= 0) return "";
  const diff = priced - price;
  if (diff < 0) return `${rupees(-diff)} above individual prices`;
  return `customer saves ${rupees(diff)} (${Math.round((diff / priced) * 100)}%)`;
}

function perkLabel(c: Combo) {
  if (c.free_herbs) return "Free herbs";
  return c.discount_pct > 0 ? `${c.discount_pct}% below individual prices` : "No discount";
}

// Builds the form from a saved combo. Freebies are the free items.
function formFromCombo(c: Combo, keepIdentity: boolean): Form {
  const veg = c.items.filter((i) => !i.is_free);
  const free = c.items.filter((i) => i.is_free);
  const freebies = { ...EMPTY_FREEBIES };
  for (const def of FREEBIES) {
    if (free.some((i) => def.match.test(i.product?.title ?? ""))) freebies[def.key] = true;
  }
  const d = String(c.discount_pct);
  return {
    id: keepIdentity ? c.id : null,
    name: keepIdentity ? c.name : "",
    price: keepIdentity ? String(c.price) : "",
    sort_order: keepIdentity ? String(c.sort_order) : "0",
    is_active: keepIdentity ? c.is_active : false,
    discount: (["2", "3", "5"].includes(d) ? d : "0") as Discount,
    vegs: veg.map((i) => ({ product_id: i.product_id, grams: String(i.grams) })),
    freebies,
    freeGrams: free[0] ? String(free[0].grams) : DEFAULT_FREE_GRAMS,
  };
}

export default function AdminCombos() {
  const toast = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const [combos, setCombos] = useState<Combo[]>([]);
  const [form, setForm] = useState<Form>(emptyForm());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  async function loadProducts() {
    try {
      const pr = await adminApi.get<{ items: Product[] }>("/admin/combos/products");
      setProducts(pr.data.items);
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't load the product list"));
    }
  }

  async function loadCombos(): Promise<Combo[]> {
    try {
      const cr = await adminApi.get<{ items: Combo[] }>("/admin/combos");
      setCombos(cr.data.items);
      return cr.data.items;
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't load combos"));
      return [];
    } finally {
      setLoading(false);
    }
  }

  async function load(): Promise<Combo[]> {
    const [, list] = await Promise.all([loadProducts(), loadCombos()]);
    return list;
  }

  async function uploadComboImage(c: Combo, file: File) {
    try {
      const body = new FormData();
      body.append("file", file);
      await adminApi.post(`/admin/combos/${c.id}/image`, body);
      toast.success("Combo picture uploaded");
      loadCombos();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't upload that picture"));
    }
  }

  useEffect(() => {
    load().then((list) => {
      const last = list.find((c) => c.id === readLast()) ?? list[0];
      if (last) setForm(formFromCombo(last, false));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-scale: whenever the price, the chosen vegetables or the slot count change,
  // amounts are recalculated so the vegetables add up to the price.
  const price = Number(form.price) || 0;
  const vegKey = form.vegs.map((v) => v.product_id).join("|");
  useEffect(() => {
    setForm((f) => {
      const next = autoScale(f.vegs, Number(f.price) || 0, productById);
      return { ...f, vegs: f.vegs.map((v, i) => ({ ...v, grams: next[i] })) };
    });
  }, [form.price, vegKey, productById]);

  const freeProduct = (key: FreeKey) => products.find((p) => freebieDef(key).match.test(p.title));
  const anyFree = FREEBIES.some((f) => form.freebies[f.key]);

  function valueOfLine(l: Line): number {
    const p = l.product_id ? productById.get(l.product_id) : undefined;
    const g = Number(l.grams) || 0;
    return p?.rate_per_kg && g > 0 ? (g / 1000) * p.rate_per_kg : 0;
  }
  // Cost to us: market price per kg times grams, for the margin line.
  function costOfLine(l: Line): number {
    const p = l.product_id ? productById.get(l.product_id) : undefined;
    if (!p || p.market_rate_per_kg == null) return 0;
    return ((Number(l.grams) || 0) / 1000) * p.market_rate_per_kg;
  }

  const vegValues = form.vegs.map(valueOfLine);
  const pricedValue = vegValues.reduce((s, v) => s + v, 0);
  const shares = allocateToPrice(vegValues, price);
  const costTotal = form.vegs.reduce((s, l) => s + costOfLine(l), 0);
  const profit = price > 0 ? price - costTotal : 0;
  const marginPct = price > 0 ? (profit / price) * 100 : 0;
  const suggested = Math.round(pricedValue * (1 - Number(form.discount) / 100));

  function setVegCount(n: number) {
    setForm((f) => ({
      ...f,
      vegs: Array.from({ length: n }, (_, i) => f.vegs[i] ?? { product_id: "", grams: "" }),
    }));
  }

  function setVegProduct(i: number, productId: string) {
    setForm((f) => ({ ...f, vegs: f.vegs.map((v, j) => (j === i ? { ...v, product_id: productId } : v)) }));
  }

  function setVegGrams(i: number, grams: string) {
    setForm((f) => ({ ...f, vegs: f.vegs.map((v, j) => (j === i ? { ...v, grams } : v)) }));
  }

  function toggleFreebie(key: FreeKey, on: boolean) {
    setForm((f) => ({ ...f, freebies: { ...f.freebies, [key]: on } }));
  }

  function validate(): string | null {
    if (!form.name.trim()) return "Give the combo a name";
    if (!(price > 0)) return "Enter the combo price";
    if (form.vegs.length === 0) return "Choose how many vegetables this combo has";
    if (form.vegs.some((v) => !v.product_id)) return "Choose a vegetable for every slot";
    const vegIds = form.vegs.map((v) => v.product_id);
    if (new Set(vegIds).size !== vegIds.length) return "Each vegetable can only be added once";
    for (const v of form.vegs) {
      const name = productById.get(v.product_id)?.title ?? "A vegetable";
      const g = Number(v.grams);
      if (!(g > 0) || g % GRAM_STEP !== 0) {
        return `${name}: set the amount in steps of 50 g (it has no pack size, so it can't be scaled automatically)`;
      }
    }
    const freeKeys = FREEBIES.filter((f) => form.freebies[f.key]).map((f) => f.key);
    const freeIds: string[] = [];
    for (const key of freeKeys) {
      const p = freeProduct(key);
      if (!p) return `${freebieDef(key).label} isn't published. Publish it first, then add it as a freebie.`;
      freeIds.push(p.id);
    }
    if (freeKeys.length > MAX_FREE) return `Up to ${MAX_FREE} freebies`;
    if (freeKeys.length > 0) {
      const fg = Number(form.freeGrams);
      if (!(fg > 0) || fg % GRAM_STEP !== 0) return "Freebie amount must be in steps of 50 g";
      if (Number(form.discount) > 0) return "Choose either a discount or freebies, not both";
    }
    if (vegIds.some((id) => freeIds.includes(id))) return "A freebie can't also be a vegetable in the same combo";
    if (vegIds.length + freeIds.length > MAX_TOTAL) return `A combo can have up to ${MAX_TOTAL} products`;
    return null;
  }

  async function save() {
    const err = validate();
    if (err) {
      toast.error(err);
      return;
    }
    const freeKeys = FREEBIES.filter((f) => form.freebies[f.key]).map((f) => f.key);
    const fg = Number(form.freeGrams) || 0;
    const body = {
      name: form.name.trim(),
      price,
      sort_order: Number(form.sort_order) || 0,
      is_active: form.is_active,
      discount_pct: freeKeys.length > 0 ? 0 : Number(form.discount),
      free_herbs: freeKeys.length > 0,
      items: [
        ...form.vegs.map((v) => ({
          product_id: v.product_id,
          grams: Number(v.grams),
          weight: WEIGHT,
          min_grams: 0,
          max_grams: MAX_GRAMS,
          is_locked: false,
          is_free: false,
        })),
        ...freeKeys.map((key) => ({
          product_id: freeProduct(key)!.id,
          grams: fg,
          weight: WEIGHT,
          min_grams: 0,
          max_grams: MAX_GRAMS,
          is_locked: true,
          is_free: true,
        })),
      ],
    };
    setSaving(true);
    try {
      if (form.id) {
        await adminApi.patch(`/admin/combos/${form.id}`, body);
        writeLast(form.id);
        toast.success("Combo updated");
      } else {
        const res = await adminApi.post<Combo>("/admin/combos", body);
        writeLast(res.data.id);
        toast.success("Combo added");
      }
      setForm(emptyForm());
      await load();
    } catch (e) {
      toast.error(friendlyError(e, "Couldn't save that combo"));
    } finally {
      setSaving(false);
    }
  }

  function edit(c: Combo) {
    setForm(formFromCombo(c, true));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function copy(c: Combo) {
    setForm({ ...formFromCombo(c, false), name: `${c.name} (copy)` });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function toggle(c: Combo) {
    try {
      await adminApi.patch(`/admin/combos/${c.id}`, { is_active: !c.is_active });
      await load();
    } catch (e) {
      toast.error(friendlyError(e, "Couldn't change that combo"));
    }
  }

  async function remove(c: Combo) {
    if (!window.confirm(`Delete "${c.name}"? This can't be undone.`)) return;
    try {
      await adminApi.delete(`/admin/combos/${c.id}`);
      toast.success("Combo deleted");
      if (form.id === c.id) setForm(emptyForm());
      await load();
    } catch (e) {
      toast.error(friendlyError(e, "Couldn't delete that combo"));
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Combos</h1>
        <p className="mt-1 text-sm text-gray-600">
          Choose the combo price and how many vegetables it has. Amounts scale to the price automatically. Add up to {MAX_FREE} free herbs.
          Only published products appear here. Customers see a combo only while it is on.
        </p>
      </div>

      <section className="space-y-4 rounded-xl border bg-white p-4">
        <h2 className="font-semibold">{form.id ? "Edit combo" : "New combo"}</h2>

        {!form.id && combos.length > 0 && (
          <label className="block text-sm">
            Start from a previous combo (vegetables and freebies carry over)
            <select
              className={inputClass}
              value=""
              onChange={(e) => {
                const c = combos.find((x) => x.id === e.target.value);
                if (c) setForm(formFromCombo(c, false));
              }}
            >
              <option value="">Choose a combo to copy from</option>
              {combos.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.items.filter((i) => !i.is_free).length} vegetables
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="grid gap-3 sm:grid-cols-4">
          <label className="text-sm sm:col-span-2">
            Name
            <input
              className={inputClass}
              maxLength={80}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Family veg pack"
            />
          </label>
          <label className="text-sm">
            Combo price (₹)
            <input
              className={inputClass}
              inputMode="decimal"
              value={form.price}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setForm({ ...form, price: e.target.value })}
              placeholder="299"
            />
          </label>
          <label className="text-sm">
            Vegetables
            <select
              className={inputClass}
              value={form.vegs.length}
              onChange={(e) => setVegCount(Number(e.target.value))}
            >
              <option value={0}>Choose</option>
              {Array.from({ length: MAX_VEG }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>

        {form.vegs.length === 0 && (
          <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">
            Choose how many vegetables this combo has. A row appears for each one.
          </p>
        )}

        <div className="space-y-2">
          {form.vegs.map((line, i) => {
            const p = line.product_id ? productById.get(line.product_id) : undefined;
            const value = valueOfLine(line);
            return (
              <div key={i} className="grid items-center gap-2 rounded-lg border p-3 sm:grid-cols-12">
                <label className="text-xs text-gray-600 sm:col-span-6">
                  Vegetable {i + 1}
                  <select
                    className={inputClass}
                    value={line.product_id}
                    onChange={(e) => setVegProduct(i, e.target.value)}
                  >
                    <option value="">Choose a vegetable</option>
                    {products.map((prod) => (
                      <option key={prod.id} value={prod.id}>
                        {prod.title} · ₹{Math.round(prod.sale_price)}/{prod.pack_size || prod.unit_label || "pack"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-gray-600 sm:col-span-2">
                  Grams
                  <input
                    className={inputClass}
                    inputMode="numeric"
                    value={line.grams}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setVegGrams(i, e.target.value)}
                    disabled={!line.product_id}
                  />
                </label>
                <div className="text-right text-xs text-gray-700 sm:col-span-4">
                  <span className="block font-medium">{value > 0 ? rupees(value) : "—"}</span>
                  {price > 0 && value > 0 && <span className="block text-gray-600">share {rupees(shares[i])}</span>}
                  {p && !p.rate_per_kg && (
                    <span className="block text-amber-700">No pack size, so set grams by hand</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-sm font-medium">Freebies (up to {MAX_FREE}, free for the customer)</p>
          <div className="flex flex-wrap gap-4">
            {FREEBIES.map((def) => {
              const found = !!freeProduct(def.key);
              return (
                <label key={def.key} className={`flex items-center gap-2 text-sm ${found ? "" : "text-gray-400"}`}>
                  <input
                    type="checkbox"
                    disabled={!found}
                    checked={form.freebies[def.key]}
                    onChange={(e) => toggleFreebie(def.key, e.target.checked)}
                  />
                  {def.label}
                  {!found && " (not published)"}
                </label>
              );
            })}
          </div>
          {anyFree && (
            <label className="flex items-center gap-2 text-xs text-gray-600">
              Amount of each freebie (g)
              <input
                className="w-24 rounded-lg border border-gray-300 px-2 py-1 text-sm"
                inputMode="numeric"
                value={form.freeGrams}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setForm({ ...form, freeGrams: e.target.value })}
              />
            </label>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm">
            Discount instead of freebies
            <select
              className={inputClass}
              value={form.discount}
              disabled={anyFree}
              onChange={(e) => setForm({ ...form, discount: e.target.value as Discount })}
            >
              <option value="0">No discount</option>
              <option value="2">2% below individual prices</option>
              <option value="3">3% below individual prices</option>
              <option value="5">5% below individual prices</option>
            </select>
          </label>
          <label className="text-sm">
            Sort order
            <input
              className={inputClass}
              inputMode="numeric"
              value={form.sort_order}
              onChange={(e) => setForm({ ...form, sort_order: e.target.value })}
            />
          </label>
          <label className="flex items-end gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
            />
            Show to customers
          </label>
        </div>

        {form.vegs.length > 0 && (
          <div
            className={`rounded-lg p-3 text-sm ${
              pricedValue === 0
                ? "bg-gray-50 text-gray-600"
                : price > 0 && price <= pricedValue
                  ? "bg-green-50 text-green-800"
                  : "bg-amber-50 text-amber-900"
            }`}
          >
            {pricedValue === 0
              ? "Choose vegetables with pack sizes to see the value."
              : `Vegetables at individual prices ${rupees(pricedValue)} · Combo price ${price > 0 ? rupees(price) : "not set"}${
                  price > 0 ? ` · ${fitLine(pricedValue, price)}` : ""
                }`}
            {pricedValue > 0 && Number(form.discount) > 0 && !anyFree && (
              <span className="block text-xs">Suggested price with discount: ₹{suggested}</span>
            )}
          </div>
        )}

        {price > 0 && costTotal > 0 && (
          <p className={`text-xs ${marginPct < 10 ? "text-red-600" : "text-gray-600"}`}>
            Cost at market {rupees(costTotal)} · Profit {rupees(profit)} · Margin {marginPct.toFixed(1)}%
            {marginPct < 10 ? " · low margin" : ""}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="rounded-lg bg-green-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {saving ? "Saving…" : form.id ? "Save changes" : "Add combo"}
          </button>
          {(form.id || form.name || form.vegs.length > 0 || price > 0) && (
            <button
              type="button"
              onClick={() => setForm(emptyForm())}
              className="rounded-lg border px-4 py-2 text-sm hover:bg-gray-50"
            >
              Clear
            </button>
          )}
        </div>
      </section>

      <section className="rounded-xl border bg-white">
        {loading ? (
          <p className="p-4 text-sm text-gray-600">Loading combos…</p>
        ) : combos.length === 0 ? (
          <p className="p-4 text-sm text-gray-600">No combos yet. Build one above.</p>
        ) : (
          combos.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 border-t p-4 first:border-t-0">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {c.name} <span className="text-gray-600">· {rupees(c.price)}</span>
                </p>
                <p className="text-xs text-gray-600">
                  {c.items.filter((i) => !i.is_free).length} vegetables · individual {rupees(c.priced_value)} · {perkLabel(c)}
                </p>
                <p className="mt-1 text-xs text-gray-500">
                  {c.items
                    .map((i) => `${i.product?.title ?? "Removed product"} ${i.grams} g${i.is_free ? " (free)" : ""}`)
                    .join(", ")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => toggle(c)}
                className={`rounded-full px-3 py-1 text-xs font-medium ${
                  c.is_active ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-600"
                }`}
              >
                {c.is_active ? "On" : "Off"}
              </button>
              <button
                type="button"
                onClick={() => edit(c)}
                className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-sm hover:bg-gray-50"
              >
                <Pencil size={14} /> Edit
              </button>
              <button
                type="button"
                onClick={() => copy(c)}
                className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-sm hover:bg-gray-50"
              >
                <Copy size={14} /> Copy
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-3 py-1.5 text-sm hover:bg-gray-50">
                <ImagePlus size={14} /> {c.image_url ? "Replace picture" : "Upload picture"}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) uploadComboImage(c, file);
                    e.target.value = "";
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => remove(c)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-red-50 hover:text-red-700"
                aria-label="Delete combo"
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
