import { useEffect, useMemo, useState } from "react";
import { Copy, ImagePlus, Pencil, Trash2 } from "lucide-react";
import { useToast } from "../../components/admin/Toast";
import { adminApi } from "../../lib/adminApi";
import { friendlyError } from "../../lib/errorMessage";

interface Product {
  id: string;
  title: string;
  sale_price: number;
  market_price: number | null;
  unit_label: string | null;
  pack_size: string | null;
  stock_remaining: number;
}

interface ComboItem {
  product_id: string;
  units: number | null;
  grams: number | null;
  label: string;
  is_free: boolean;
  product: (Product & { pack_grams: number | null }) | null;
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

// qty is grams for weight products and units for piece/bunch products.
interface Line {
  product_id: string;
  qty: number;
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
}

const WEIGHT_STEP = 50;
const MAX_WEIGHT_GRAMS = 1000; // every weight product can go up to this in a combo
const MIN_UNITS = 1;
const MAX_UNITS = 3;
const MAX_VEG = 15;
const MAX_TOTAL = 18;
const MAX_FREE = 3;
const inputClass = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const rupees = (n: number) => `₹${Math.round(n)}`;

const FREEBIES: { key: FreeKey; label: string; match: RegExp }[] = [
  { key: "coriander", label: "Coriander leaves", match: /coriander/i },
  { key: "curry", label: "Curry leaves", match: /curry\s*leaves/i },
  { key: "mint", label: "Mint", match: /\bmint\b/i },
];
const freebieDef = (key: FreeKey) => FREEBIES.find((f) => f.key === key)!;
const EMPTY_FREEBIES: Record<FreeKey, boolean> = { coriander: false, curry: false, mint: false };

// How a product can be used in a combo. Weight products (kg or g packs) are
// portions in 50 g steps up to the pack. Pieces, bunches and packs are whole units, 1 to 3.
export interface Kind {
  isWeight: boolean;
  step: number; // smallest amount: 50 g or 1 unit
  min: number;
  max: number;
  pricePerStep: number; // price of one step
  marketPerStep: number | null;
}

export function packGrams(pack: string | null | undefined): number | null {
  const m = /^\s*([\d.]+)\s*(kg|g)\b/i.exec(pack ?? "");
  if (!m) return null;
  const v = Number(m[1]);
  if (!(v > 0)) return null;
  return m[2].toLowerCase() === "kg" ? v * 1000 : v;
}

export function kindOf(p: Product): Kind {
  const grams = packGrams(p.pack_size);
  if (grams) {
    const max = MAX_WEIGHT_GRAMS;
    return {
      isWeight: true,
      step: WEIGHT_STEP,
      min: WEIGHT_STEP,
      max,
      pricePerStep: (p.sale_price * WEIGHT_STEP) / grams,
      marketPerStep: p.market_price == null ? null : (p.market_price * WEIGHT_STEP) / grams,
    };
  }
  return {
    isWeight: false,
    step: 1,
    min: MIN_UNITS,
    max: MAX_UNITS,
    pricePerStep: p.sale_price,
    marketPerStep: p.market_price,
  };
}

// Moves an amount to the nearest whole step inside the product's range.
export function clampQty(k: Kind, qty: number): number {
  const steps = Math.round(qty / k.step);
  return Math.min(k.max, Math.max(k.min, steps * k.step));
}

// The product's own selling unit, as the storefront shows it: its pack size, else its unit.
export function packLabel(p: { pack_size: string | null; unit_label: string | null }): string {
  return p.pack_size || p.unit_label || "pack";
}

// Random starting amount inside a product's own range.
function randomQty(k: Kind): number {
  const choices = Math.floor((k.max - k.min) / k.step) + 1;
  return k.min + Math.floor(Math.random() * choices) * k.step;
}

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
  };
}

// Moves each line one step at a time, staying inside its own range, only when that
// brings the total closer to the price. Lines already close keep their start.
export function fitToPrice(
  items: { min: number; max: number; step: number; pricePerStep: number; qty: number }[],
  target: number,
): number[] {
  const steps = items.map((i) => i.qty / i.step);
  const lo = items.map((i) => i.min / i.step);
  const hi = items.map((i) => i.max / i.step);
  const total = (s: number[]) => items.reduce((acc, i, k) => acc + s[k] * i.pricePerStep, 0);
  for (let iter = 0; iter < 2000; iter++) {
    const gap = total(steps) - target;
    if (Math.abs(gap) < 1e-9) break;
    const dir = gap > 0 ? -1 : 1;
    let best = -1;
    let bestAbs = Math.abs(gap);
    items.forEach((i, k) => {
      const next = steps[k] + dir;
      if (next < lo[k] - 1e-9 || next > hi[k] + 1e-9 || i.pricePerStep <= 0) return;
      const after = Math.abs(gap + dir * i.pricePerStep);
      if (after < bestAbs - 1e-9) {
        bestAbs = after;
        best = k;
      }
    });
    if (best < 0) break;
    steps[best] += dir;
  }
  return steps.map((s, k) => s * items[k].step);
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
  const veg = c.items.filter((i) => !i.is_free && i.product);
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
    vegs: veg.map((i) => ({ product_id: i.product_id, qty: (i.grams ?? i.units ?? 1) as number })),
    freebies,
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
  const kindById = (productId: string): Kind | null => {
    const p = productById.get(productId);
    return p ? kindOf(p) : null;
  };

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

  // Keep every amount inside its product's own range, then adjust to the price
  // whenever the price, the chosen products or product prices change.
  const price = Number(form.price) || 0;
  const vegKey = form.vegs.map((v) => v.product_id).join("|");
  useEffect(() => {
    setForm((f) => {
      const kinds = f.vegs.map((v) => kindById(v.product_id));
      if (f.vegs.length === 0 || kinds.some((k) => k === null)) return f;
      const clamped = f.vegs.map((v, i) => clampQty(kinds[i]!, v.qty));
      const target = Number(f.price) || 0;
      const next =
        target > 0
          ? fitToPrice(
              f.vegs.map((_, i) => {
                const k = kinds[i]!;
                return { min: k.min, max: k.max, step: k.step, pricePerStep: k.pricePerStep, qty: clamped[i] };
              }),
              target,
            )
          : clamped;
      if (next.every((q, i) => q === f.vegs[i].qty)) return f;
      return { ...f, vegs: f.vegs.map((v, i) => ({ ...v, qty: next[i] })) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.price, vegKey, productById]);

  const freeProduct = (key: FreeKey) => products.find((p) => freebieDef(key).match.test(p.title));
  const anyFree = FREEBIES.some((f) => form.freebies[f.key]);

  // Value and cost of one line, in the product's own selling unit.
  function lineValue(l: Line): number {
    const k = kindById(l.product_id);
    if (!k) return 0;
    return (l.qty / k.step) * k.pricePerStep;
  }
  function lineCost(l: Line): number {
    const k = kindById(l.product_id);
    if (!k || k.marketPerStep == null) return 0;
    return (l.qty / k.step) * k.marketPerStep;
  }

  const pricedValue = form.vegs.reduce((s, l) => s + lineValue(l), 0);
  const costTotal = form.vegs.reduce((s, l) => s + lineCost(l), 0);
  const profit = price > 0 ? price - costTotal : 0;
  const marginPct = price > 0 ? (profit / price) * 100 : 0;
  const suggested = Math.round(pricedValue * (1 - Number(form.discount) / 100));

  function setVegCount(n: number) {
    setForm((f) => ({
      ...f,
      vegs: Array.from({ length: n }, (_, i) => {
        if (f.vegs[i]) return f.vegs[i];
        return { product_id: "", qty: 0 };
      }),
    }));
  }

  function setVegProduct(i: number, productId: string) {
    const p = productById.get(productId);
    const k = p ? kindOf(p) : null;
    setForm((f) => ({
      ...f,
      vegs: f.vegs.map((v, j) => (j === i ? { product_id: productId, qty: k ? randomQty(k) : 0 } : v)),
    }));
  }

  function setVegQty(i: number, qty: number) {
    setForm((f) => ({ ...f, vegs: f.vegs.map((v, j) => (j === i ? { ...v, qty } : v)) }));
  }

  function toggleFreebie(key: FreeKey, on: boolean) {
    setForm((f) => ({ ...f, freebies: { ...f.freebies, [key]: on } }));
  }

  function validate(): string | null {
    if (!form.name.trim()) return "Give the combo a name";
    if (!(price > 0)) return "Enter the combo price";
    if (form.vegs.length === 0) return "Choose how many products this combo has";
    if (form.vegs.some((v) => !v.product_id)) return "Choose a product for every slot";
    const vegIds = form.vegs.map((v) => v.product_id);
    if (new Set(vegIds).size !== vegIds.length) return "Each product can only be added once";
    for (const v of form.vegs) {
      const k = kindById(v.product_id)!;
      const name = productById.get(v.product_id)?.title ?? "A product";
      if (!Number.isInteger(v.qty) || v.qty < k.min || v.qty > k.max || v.qty % k.step !== 0) {
        return k.isWeight
          ? `${name}: amount must be in 50 g steps up to ${k.max} g`
          : `${name}: ${MIN_UNITS} to ${MAX_UNITS} units`;
      }
    }
    const freeKeys = FREEBIES.filter((f) => form.freebies[f.key]).map((f) => f.key);
    if (freeKeys.length > MAX_FREE) return `Up to ${MAX_FREE} freebies`;
    const freeIds: string[] = [];
    for (const key of freeKeys) {
      const p = freeProduct(key);
      if (!p) return `${freebieDef(key).label} isn't published. Publish it first, then add it as a freebie.`;
      freeIds.push(p.id);
    }
    if (freeKeys.length > 0 && Number(form.discount) > 0) return "Choose either a discount or freebies, not both";
    if (vegIds.some((id) => freeIds.includes(id))) return "A freebie can't also be a product in the same combo";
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
    const itemFor = (productId: string, qty: number | null, isFree: boolean) => {
      const k = kindById(productId)!;
      return k.isWeight
        ? { product_id: productId, grams: qty ?? WEIGHT_STEP, units: null, is_free: isFree }
        : { product_id: productId, units: qty ?? MIN_UNITS, grams: null, is_free: isFree };
    };
    const body = {
      name: form.name.trim(),
      price,
      sort_order: Number(form.sort_order) || 0,
      is_active: form.is_active,
      discount_pct: freeKeys.length > 0 ? 0 : Number(form.discount),
      free_herbs: freeKeys.length > 0,
      items: [
        ...form.vegs.map((v) => itemFor(v.product_id, v.qty, false)),
        // Freebies are always the smallest step: 50 g, or 1 unit.
        ...freeKeys.map((key) => {
          const id = freeProduct(key)!.id;
          return itemFor(id, null, true);
        }),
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
          Choose the combo price and how many products it has. Weight products (kg or g packs) are added in 50 g portions, from 50 g up to 1000 g.
          Pieces, bunches and packs are 1 to 3 units. Amounts start at random and adjust to the price.
          Freebies are the smallest amount, up to {MAX_FREE}. Customers see a combo only while it is on.
        </p>
      </div>

      <section className="space-y-4 rounded-xl border bg-white p-4">
        <h2 className="font-semibold">{form.id ? "Edit combo" : "New combo"}</h2>

        {!form.id && combos.length > 0 && (
          <label className="block text-sm">
            Start from a previous combo (products and freebies carry over)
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
                  {c.name} · {c.items.filter((i) => !i.is_free).length} products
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
            Products
            <select className={inputClass} value={form.vegs.length} onChange={(e) => setVegCount(Number(e.target.value))}>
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
            Choose how many products this combo has. A row appears for each one.
          </p>
        )}

        <div className="space-y-2">
          {form.vegs.map((line, i) => {
            const p = line.product_id ? productById.get(line.product_id) : undefined;
            const k = p ? kindOf(p) : null;
            const value = lineValue(line);
            const qtyOptions = k
              ? Array.from({ length: Math.round((k.max - k.min) / k.step) + 1 }, (_, n) => k.min + n * k.step)
              : [];
            return (
              <div key={i} className="grid items-center gap-2 rounded-lg border p-3 sm:grid-cols-12">
                <label className="text-xs text-gray-600 sm:col-span-6">
                  Product {i + 1}
                  <select className={inputClass} value={line.product_id} onChange={(e) => setVegProduct(i, e.target.value)}>
                    <option value="">Choose a product</option>
                    {products.map((prod) => (
                      <option key={prod.id} value={prod.id}>
                        {prod.title} · ₹{Math.round(prod.sale_price)} per {prod.pack_size || prod.unit_label || "pack"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-gray-600 sm:col-span-2">
                  {k?.isWeight ? "Grams" : "Units"}
                  <select
                    className={inputClass}
                    value={line.qty}
                    disabled={!k}
                    onChange={(e) => setVegQty(i, Number(e.target.value))}
                  >
                    {qtyOptions.map((q) => (
                      <option key={q} value={q}>
                        {k?.isWeight ? `${q} g` : `${q} × ${p ? packLabel(p) : ""}`}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="text-right text-xs text-gray-700 sm:col-span-4">
                  <span className="block font-medium">{value > 0 ? rupees(value) : "—"}</span>
                  {p && k && (
                    <span className="block text-gray-600">
                      {k.isWeight
                        ? `${line.qty} g of ${p.pack_size} · ₹${Math.round(p.sale_price)}`
                        : `${line.qty} × ₹${Math.round(p.sale_price)} per ${packLabel(p)}`}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-sm font-medium">Freebies (up to {MAX_FREE}, smallest amount, free for the customer)</p>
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
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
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
              ? "Choose products to see the value."
              : `Products at individual prices ${rupees(pricedValue)} · Combo price ${price > 0 ? rupees(price) : "not set"}${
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
                  {c.items.filter((i) => !i.is_free).length} products · individual {rupees(c.priced_value)} · {perkLabel(c)}
                </p>
                <p className="mt-1 text-xs text-gray-500">
                  {c.items
                    .map((i) => `${i.product?.title ?? "Removed product"} ${i.label}${i.is_free ? " (free)" : ""}`)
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
