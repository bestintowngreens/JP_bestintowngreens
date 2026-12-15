import { useEffect, useMemo, useState } from "react";
import { Copy, ImagePlus, Pencil, Plus, Trash2, Wand2 } from "lucide-react";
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

type Perk = "none" | "2" | "3" | "5" | "herbs";

interface Row {
  product_id: string;
  grams: string;
  weight: string;
  min: string;
  max: string;
  locked: boolean;
  free: boolean;
}

interface Form {
  id: string | null;
  name: string;
  price: string;
  sort_order: string;
  is_active: boolean;
  perk: Perk;
  rows: Row[];
}

const MAX_ITEMS = 18;
const GRAM_STEP = 50;
const MAX_GRAMS = 50000;
const HERB_GRAMS = 50;
const TOLERANCE_RS = 10;
const inputClass = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const rupees = (n: number) => `₹${Math.round(n)}`;
const BLANK_ROW: Row = { product_id: "", grams: "", weight: "2", min: "100", max: "2000", locked: false, free: false };
const EMPTY: Form = { id: null, name: "", price: "", sort_order: "0", is_active: false, perk: "none", rows: [{ ...BLANK_ROW }] };

interface SplitItem {
  rate: number;
  weight: number;
  min: number;
  max: number;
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

function clampToStep(g: number, min: number, max: number) {
  const rounded = Math.round(g / GRAM_STEP) * GRAM_STEP;
  return Math.min(max, Math.max(min, rounded));
}

// Splits a budget across products in proportion to their weights. Any product
// that would fall outside its min/max is pinned to that limit and the rest of
// the budget is shared again. Finally it nudges amounts in 50 g steps so the
// total lands as close to the budget as the steps allow.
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

function fitLine(priced: number, price: number) {
  if (price <= 0 || priced <= 0) return "";
  const diff = priced - price;
  if (diff < 0) return `${rupees(-diff)} above individual prices`;
  return `customer saves ${rupees(diff)} (${Math.round((diff / priced) * 100)}%)`;
}

function perkLabel(c: Combo) {
  if (c.free_herbs) return "Free curry leaves and coriander";
  return c.discount_pct > 0 ? `${c.discount_pct}% below individual prices` : "No discount";
}

export default function AdminCombos() {
  const toast = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const [combos, setCombos] = useState<Combo[]>([]);
  const [form, setForm] = useState<Form>(EMPTY);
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

  useEffect(() => {
    load().then((list) => {
      const last = list.find((c) => c.id === readLast()) ?? list[0];
      if (last) applyTemplate(last);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function rateOf(productId: string): number | null {
    return productById.get(productId)?.rate_per_kg ?? null;
  }

  // Cost to us: market price per kg × grams. Used for the margin line.
  function costOf(row: Row): number {
    const p = row.product_id ? productById.get(row.product_id) : undefined;
    if (!p || p.market_rate_per_kg == null || row.free) return 0;
    return ((Number(row.grams) || 0) / 1000) * p.market_rate_per_kg;
  }

  function valueOf(row: Row): number {
    const rate = rateOf(row.product_id);
    const g = Number(row.grams);
    return rate && g > 0 ? (g / 1000) * rate : 0;
  }

  const target = Number(form.price) || 0;
  const discountPct = form.perk === "2" || form.perk === "3" || form.perk === "5" ? Number(form.perk) : 0;
  const costTotal = form.rows.reduce((s, r) => s + costOf(r), 0);
  const profit = target > 0 ? target - costTotal : 0;
  const marginPct = target > 0 ? (profit / target) * 100 : 0;
  const pricedValue = form.rows.filter((r) => r.product_id && !r.free).reduce((s, r) => s + valueOf(r), 0);
  const suggested = Math.round(pricedValue * (1 - discountPct / 100));
  const hasPriced = pricedValue > 0;
  // Live split: free items pay nothing, the rest share the combo price by their value.
  const shares = allocateToPrice(form.rows.map((r) => (r.product_id && !r.free ? valueOf(r) : 0)), target);

  function updateRow(index: number, patch: Partial<Row>) {
    setForm((f) => ({ ...f, rows: f.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)) }));
  }

  function removeRow(index: number) {
    setForm((f) => ({ ...f, rows: f.rows.filter((_, i) => i !== index) }));
  }

  function addRow() {
    if (form.rows.length >= MAX_ITEMS) {
      toast.error(`A combo can have up to ${MAX_ITEMS} products`);
      return;
    }
    setForm((f) => ({ ...f, rows: [...f.rows, { ...BLANK_ROW }] }));
  }

  function addHerbs() {
    const herbs = products.filter((p) => /curry leaves|coriander/i.test(p.title));
    const existing = new Set(form.rows.map((r) => r.product_id));
    const toAdd = herbs.filter((p) => !existing.has(p.id));
    if (toAdd.length === 0) {
      toast.error(herbs.length ? "Curry leaves and coriander are already in this combo" : "No curry leaves or coriander product found");
      return;
    }
    if (form.rows.filter((r) => r.product_id).length + toAdd.length > MAX_ITEMS) {
      toast.error(`A combo can have up to ${MAX_ITEMS} products`);
      return;
    }
    const newRows: Row[] = toAdd.map((p) => ({
      ...BLANK_ROW,
      product_id: p.id,
      grams: String(HERB_GRAMS),
      locked: true,
      free: true,
    }));
    setForm((f) => ({
      ...f,
      perk: "herbs",
      rows: [...f.rows.filter((r) => r.product_id), ...newRows],
    }));
  }

  // Auto-split: spreads the typed price across the unlocked products by weight,
  // keeping each within its min and max grams. Locked and free items keep their grams.
  function autoSplit() {
    if (target <= 0) {
      toast.error("Type the combo price first");
      return;
    }
    const priced = form.rows.filter((r) => r.product_id);
    const splittable = priced.filter((r) => !r.locked && !r.free);
    if (splittable.length === 0) {
      toast.error("Add products to split. Locked items keep their own grams.");
      return;
    }
    for (const r of splittable) {
      const name = productById.get(r.product_id)?.title ?? "A product";
      if (!rateOf(r.product_id)) {
        toast.error(`${name} has no weight in its pack size, so it can't be split`);
        return;
      }
      if (Number(r.min) > Number(r.max)) {
        toast.error(`${name}: min grams can't be more than max grams`);
        return;
      }
    }
    const lockedValue = priced.filter((r) => r.locked && !r.free).reduce((s, r) => s + valueOf(r), 0);
    const budget = target - lockedValue;
    if (budget <= 0) {
      toast.error("Locked items already cost more than the combo price");
      return;
    }
    const grams = splitToBudget(
      splittable.map((r) => ({
        rate: rateOf(r.product_id) as number,
        weight: Number(r.weight) || 2,
        min: Number(r.min) || 0,
        max: Number(r.max) || MAX_GRAMS,
      })),
      budget,
    );
    const byProduct = new Map(splittable.map((r, i) => [r.product_id, grams[i]]));
    const achieved =
      lockedValue +
      splittable.reduce((s, r, i) => s + (grams[i] / 1000) * (rateOf(r.product_id) as number), 0);
    const gap = achieved - target;
    const outside = Math.abs(gap) > TOLERANCE_RS;
    // Costliest items go to the top; free items go last.
    const valueAfter = (productId: string, g: number) => (g / 1000) * (rateOf(productId) ?? 0);
    setForm((f) => {
      const updated = f.rows.map((r) =>
        byProduct.has(r.product_id) ? { ...r, grams: String(byProduct.get(r.product_id)) } : r,
      );
      const sorted = [...updated].sort((a, b) => {
        const va = a.free || !a.product_id ? -1 : valueAfter(a.product_id, Number(a.grams) || 0);
        const vb = b.free || !b.product_id ? -1 : valueAfter(b.product_id, Number(b.grams) || 0);
        return vb - va;
      });
      return { ...f, price: f.price || String(Math.round(target)), rows: sorted };
    });
    if (outside) {
      toast.error(
        `Split applied, but it comes to ${rupees(achieved)} against ₹${Math.round(target)} (gap ${rupees(Math.abs(gap))}, more than ₹${TOLERANCE_RS}). You can still save; adjust the grams if you want it closer.`,
      );
    } else {
      toast.success("Amounts split to the price, costliest items on top");
    }
  }

  function usePriceSuggestion() {
    if (!hasPriced) {
      toast.error("Add products with weights first");
      return;
    }
    setForm((f) => ({ ...f, price: String(suggested) }));
  }

  function validate(): string | null {
    if (!form.name.trim()) return "Give the combo a name";
    if (!(target > 0)) return "Enter the combo price";
    const filled = form.rows.filter((r) => r.product_id);
    if (filled.length === 0) return "Add at least one product";
    if (filled.length > MAX_ITEMS) return `A combo can have up to ${MAX_ITEMS} products`;
    const ids = filled.map((r) => r.product_id);
    if (new Set(ids).size !== ids.length) return "Each product can only be added once";
    for (const r of filled) {
      const g = Number(r.grams);
      if (!(g > 0) || g % GRAM_STEP !== 0) return "Amounts must be in steps of 50 g (for example 250, 400, 1000)";
      if (Number(r.min) > Number(r.max)) return "A product's min grams can't be more than its max";
    }
    return null;
  }

  async function save() {
    const err = validate();
    if (err) {
      toast.error(err);
      return;
    }
    const body = {
      name: form.name.trim(),
      price: target,
      sort_order: Number(form.sort_order) || 0,
      is_active: form.is_active,
      discount_pct: discountPct,
      free_herbs: form.perk === "herbs",
      items: form.rows
        .filter((r) => r.product_id)
        .map((r) => ({
          product_id: r.product_id,
          grams: Number(r.grams),
          weight: Number(r.weight) || 2,
          min_grams: Number(r.min) || 0,
          max_grams: Number(r.max) || MAX_GRAMS,
          is_locked: r.locked,
          is_free: r.free && form.perk === "herbs",
        })),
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
      setForm(EMPTY);
      await load();
    } catch (e) {
      toast.error(friendlyError(e, "Couldn't save that combo"));
    } finally {
      setSaving(false);
    }
  }

  // Starts a new combo from an existing one: same products, weights and ranges,
  // so only the grams and price need changing.
  function applyTemplate(c: Combo) {
    setForm({
      id: null,
      name: "",
      price: "",
      sort_order: "0",
      is_active: false,
      perk: c.free_herbs ? "herbs" : c.discount_pct > 0 ? (String(c.discount_pct) as Perk) : "none",
      rows: c.items.map((i) => ({
        product_id: i.product_id,
        grams: String(i.grams),
        weight: String(i.weight),
        min: String(i.min_grams),
        max: String(i.max_grams),
        locked: i.is_locked,
        free: i.is_free,
      })),
    });
  }

  function edit(c: Combo) {
    setForm({
      id: c.id,
      name: c.name,
      price: String(c.price),
      sort_order: String(c.sort_order),
      is_active: c.is_active,
      perk: c.free_herbs ? "herbs" : c.discount_pct > 0 ? (String(c.discount_pct) as Perk) : "none",
      rows: c.items.map((i) => ({
        product_id: i.product_id,
        grams: String(i.grams),
        weight: String(i.weight),
        min: String(i.min_grams),
        max: String(i.max_grams),
        locked: i.is_locked,
        free: i.is_free,
      })),
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function copy(c: Combo) {
    edit(c);
    setForm((f) => ({ ...f, id: null, name: `${c.name} (copy)`, is_active: false }));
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
      if (form.id === c.id) setForm(EMPTY);
      await load();
    } catch (e) {
      toast.error(friendlyError(e, "Couldn't delete that combo"));
    }
  }

  const filledCount = form.rows.filter((r) => r.product_id).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Combos</h1>
        <p className="mt-1 text-sm text-gray-600">
          Pick up to {MAX_ITEMS} products (for example 12 for ₹299, 18 for ₹399), set their weights and gram ranges, and split the combo price across them.
          Customers see a combo only while it is on.
        </p>
      </div>

      <section className="space-y-4 rounded-xl border bg-white p-4">
        <h2 className="font-semibold">{form.id ? "Edit combo" : "New combo"}</h2>

        {!form.id && combos.length > 0 && (
          <label className="block text-sm">
            Start from a previous combo (products, weights and ranges carry over)
            <select
              className={inputClass}
              value=""
              onChange={(e) => {
                const c = combos.find((x) => x.id === e.target.value);
                if (c) applyTemplate(c);
              }}
            >
              <option value="">Choose a combo to copy from</option>
              {combos.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.items.length} products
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
              onChange={(e) => setForm({ ...form, price: e.target.value })}
              placeholder="299"
            />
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
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm">
            Customer perk
            <select
              className={inputClass}
              value={form.perk}
              onChange={(e) => setForm({ ...form, perk: e.target.value as Perk })}
            >
              <option value="none">No perk</option>
              <option value="2">2% below individual prices</option>
              <option value="3">3% below individual prices</option>
              <option value="5">5% below individual prices</option>
              <option value="herbs">Free curry leaves and coriander</option>
            </select>
          </label>
          <div className="flex items-end sm:col-span-2">
            <button
              type="button"
              disabled={!hasPriced}
              onClick={usePriceSuggestion}
              className="rounded-lg border px-3 py-2 text-sm hover:bg-gray-50 disabled:opacity-50"
            >
              {hasPriced ? `Use suggested price ₹${suggested}` : "Add products to suggest a price"}
            </button>
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.is_active}
            onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
          />
          Show to customers
        </label>

        <div className="space-y-3">
          {form.rows.map((row, i) => {
            const p = productById.get(row.product_id);
            const g = Number(row.grams);
            const value = valueOf(row);
            const overStock = !!p && g > 0 && g / 1000 > p.stock_remaining && p.stock_remaining > 0;
            return (
              <div key={i} className="rounded-lg border p-3">
                <div className="flex items-start gap-2">
                  <select
                    className={inputClass}
                    value={row.product_id}
                    onChange={(e) => updateRow(i, { product_id: e.target.value })}
                  >
                    <option value="">Choose a product</option>
                    {products.map((prod) => (
                      <option key={prod.id} value={prod.id}>
                        {prod.title} · ₹{Math.round(prod.sale_price)}/{prod.pack_size || prod.unit_label || "pack"}
                        {prod.rate_per_kg ? ` (₹${Math.round(prod.rate_per_kg)}/kg)` : " (no weight)"}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => removeRow(i)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"
                    aria-label="Remove product"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>

                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-6">
                  <label className="text-xs text-gray-600">
                    Grams
                    <input
                      className={inputClass}
                      inputMode="numeric"
                      value={row.grams}
                      onChange={(e) => updateRow(i, { grams: e.target.value })}
                    />
                  </label>
                  <label className="text-xs text-gray-600">
                    Weight (1–5)
                    <select className={inputClass} value={row.weight} onChange={(e) => updateRow(i, { weight: e.target.value })}>
                      {[1, 2, 3, 4, 5].map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-gray-600">
                    Min g
                    <input
                      className={inputClass}
                      inputMode="numeric"
                      value={row.min}
                      onChange={(e) => updateRow(i, { min: e.target.value })}
                    />
                  </label>
                  <label className="text-xs text-gray-600">
                    Max g
                    <input
                      className={inputClass}
                      inputMode="numeric"
                      value={row.max}
                      onChange={(e) => updateRow(i, { max: e.target.value })}
                    />
                  </label>
                  <label className="flex items-center gap-2 self-end pb-2 text-xs text-gray-700">
                    <input type="checkbox" checked={row.locked} onChange={(e) => updateRow(i, { locked: e.target.checked })} />
                    Keep fixed
                  </label>
                  <div className="flex flex-col justify-end text-right text-xs text-gray-700">
                    <span className="text-right">
                    <span className="block font-medium">{value > 0 ? rupees(value) : "—"}</span>
                    {target > 0 && !row.free && value > 0 && (
                      <span className="block text-xs text-gray-600">share {rupees(shares[i])}</span>
                    )}
                  </span>
                    {perkFree(row, form.perk) && <span className="text-green-700">free for customer</span>}
                  </div>
                </div>

                {row.product_id && (
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-gray-600">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={row.free}
                        disabled={form.perk !== "herbs"}
                        onChange={(e) => updateRow(i, { free: e.target.checked, locked: e.target.checked || row.locked })}
                      />
                      Free item (needs “Free curry leaves and coriander” perk)
                    </label>
                  </div>
                )}
                {overStock && (
                  <p className="mt-1 text-xs text-amber-700">
                    On hand: {p!.stock_remaining}. Pre-orders are still accepted.
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={addRow}
            disabled={filledCount >= MAX_ITEMS}
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm hover:bg-gray-50 disabled:opacity-50"
          >
            <Plus size={16} /> Add product ({filledCount}/{MAX_ITEMS})
          </button>
          <button
            type="button"
            onClick={addHerbs}
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm hover:bg-gray-50"
          >
            <Plus size={16} /> Add curry leaves + coriander
          </button>
          <button
            type="button"
            onClick={autoSplit}
            disabled={target <= 0}
            className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            <Wand2 size={16} /> Split amounts to price
          </button>
        </div>

        <div
          className={`rounded-lg p-3 text-sm ${
            !hasPriced
              ? "bg-gray-50 text-gray-600"
              : target > 0 && target <= pricedValue
                ? "bg-green-50 text-green-800"
                : "bg-amber-50 text-amber-900"
          }`}
        >
          {!hasPriced
            ? "Add products with weights to see the value."
            : `Individual items ${rupees(pricedValue)} · Combo price ${target > 0 ? rupees(target) : "not set"}${
                target > 0 ? ` · ${fitLine(pricedValue, target)}` : ""
              }`}
        </div>

        {target > 0 && costTotal > 0 && (
          <p className={`text-xs ${marginPct < 10 ? "text-red-600" : "text-gray-600"}`}>
            Cost at market {rupees(costTotal)} · Profit {rupees(profit)} · Margin {marginPct.toFixed(1)}%
            {marginPct < 10 ? " · low margin" : ""}
            {form.rows.some((r) => r.product_id && !r.free && productById.get(r.product_id)?.market_rate_per_kg == null)
              ? " · some items have no market price, so cost is partial"
              : ""}
          </p>
        )}

        {hasPriced && target > 0 && (
          <p className="text-xs text-gray-600">
            Split to price: {rupees(shares.reduce((acc, x) => acc + x, 0))} of {rupees(target)}
            {shares.reduce((acc, x) => acc + x, 0) === Math.round(target) ? " · adds up exactly" : ""}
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
          {(form.id || form.name || form.rows.some((r) => r.product_id)) && (
            <button
              type="button"
              onClick={() => setForm(EMPTY)}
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
                  {c.items.length} products · individual {rupees(c.priced_value)} · {perkLabel(c)}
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

function perkFree(row: Row, perk: Perk) {
  return row.free && perk === "herbs";
}
