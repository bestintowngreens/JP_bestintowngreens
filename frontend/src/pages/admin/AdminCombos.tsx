import { useEffect, useMemo, useState } from "react";
import { Copy, Pencil, Plus, Trash2, Wand2 } from "lucide-react";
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
}

interface ComboItem {
  product_id: string;
  quantity: number;
  product: Product | null;
}

interface Combo {
  id: string;
  name: string;
  price: number;
  is_active: boolean;
  sort_order: number;
  discount_pct: number;
  contents_value: number;
  suggested_price: number;
  items: ComboItem[];
}

interface Row {
  product_id: string;
  quantity: string;
}

interface Form {
  id: string | null;
  name: string;
  price: string;
  sort_order: string;
  is_active: boolean;
  discount_pct: number;
  rows: Row[];
}

const STEP = 0.25;
const inputClass = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const rupees = (n: number) => `₹${Math.round(n)}`;
const EMPTY: Form = {
  id: null,
  name: "",
  price: "",
  sort_order: "0",
  is_active: false,
  discount_pct: 0,
  rows: [{ product_id: "", quantity: "1" }],
};

function savingText(contents: number, price: number) {
  if (price <= 0 || contents <= 0) return "";
  const diff = contents - price;
  if (diff < 0) return `${rupees(-diff)} above individual prices`;
  return `customer saves ${rupees(diff)} (${Math.round((diff / contents) * 100)}%)`;
}

export default function AdminCombos() {
  const toast = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const [combos, setCombos] = useState<Combo[]>([]);
  const [form, setForm] = useState<Form>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  async function load() {
    try {
      const [pr, cr] = await Promise.all([
        adminApi.get<{ items: Product[] }>("/admin/combos/products"),
        adminApi.get<{ items: Combo[] }>("/admin/combos"),
      ]);
      setProducts(pr.data.items);
      setCombos(cr.data.items);
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't load combos"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function valueOf(rows: Row[]) {
    return rows.reduce((sum, r) => {
      const p = productById.get(r.product_id);
      const q = Number(r.quantity);
      return p && q > 0 ? sum + q * p.sale_price : sum;
    }, 0);
  }

  const contents = valueOf(form.rows);
  const target = Number(form.price) || 0;
  const hasContents = contents > 0;
  const fits = target > 0 && hasContents && target <= contents;

  function updateRow(index: number, patch: Partial<Row>) {
    setForm((f) => ({
      ...f,
      rows: f.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    }));
  }

  function removeRow(index: number) {
    setForm((f) => ({
      ...f,
      rows: f.rows.length > 1 ? f.rows.filter((_, i) => i !== index) : f.rows,
    }));
  }

  function addRow() {
    setForm((f) => ({ ...f, rows: [...f.rows, { product_id: "", quantity: "1" }] }));
  }

  // Scales every quantity by the same factor so the contents land on the price,
  // rounded to quarter-units. Then the admin can fine-tune any row by hand.
  function scaleToPrice() {
    if (target <= 0 || !hasContents) {
      toast.error("Add products and a price first");
      return;
    }
    const factor = target / contents;
    setForm((f) => ({
      ...f,
      rows: f.rows.map((r) => {
        const q = Number(r.quantity);
        if (!r.product_id || !(q > 0)) return r;
        const scaled = Math.max(STEP, Math.round((q * factor) / STEP) * STEP);
        return { ...r, quantity: String(scaled) };
      }),
    }));
  }

  function validate(): string | null {
    if (!form.name.trim()) return "Give the combo a name";
    if (!(target > 0)) return "Enter the combo price";
    const filled = form.rows.filter((r) => r.product_id);
    if (filled.length === 0) return "Add at least one product";
    const ids = filled.map((r) => r.product_id);
    if (new Set(ids).size !== ids.length) return "Each product can only be added once";
    for (const r of filled) {
      const q = Number(r.quantity);
      if (!(q > 0) || Math.round(q / STEP) * STEP !== q) {
        return "Quantities must be in steps of 0.25 (0.25, 0.5, 1, 1.5...)";
      }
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
      discount_pct: form.discount_pct,
      items: form.rows
        .filter((r) => r.product_id)
        .map((r) => ({ product_id: r.product_id, quantity: Number(r.quantity) })),
    };
    setSaving(true);
    try {
      if (form.id) {
        await adminApi.patch(`/admin/combos/${form.id}`, body);
        toast.success("Combo updated");
      } else {
        await adminApi.post("/admin/combos", body);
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

  function edit(c: Combo) {
    setForm({
      id: c.id,
      name: c.name,
      price: String(c.price),
      sort_order: String(c.sort_order),
      is_active: c.is_active,
      discount_pct: c.discount_pct,
      rows: c.items.map((i) => ({ product_id: i.product_id, quantity: String(i.quantity) })),
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Copy starts a new, inactive combo from an existing one, for daily variations.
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Combos</h1>
        <p className="mt-1 text-sm text-gray-600">
          Pick products and quantities so the contents match the combo price. Change
          quantities, products or price any day. Customers see a combo only while it is on.
        </p>
      </div>

      <section className="space-y-4 rounded-xl border bg-white p-4">
        <h2 className="font-semibold">{form.id ? "Edit combo" : "New combo"}</h2>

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
              placeholder="399"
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

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.is_active}
            onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
          />
          Show to customers
        </label>

        <div className="space-y-2">
          {form.rows.map((row, i) => {
            const p = productById.get(row.product_id);
            const q = Number(row.quantity);
            const lineTotal = p && q > 0 ? q * p.sale_price : 0;
            const overStock = !!p && q > p.stock_remaining;
            return (
              <div key={i}>
                <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_4.5rem_2rem] items-center gap-2">
                  <select
                    className={inputClass}
                    value={row.product_id}
                    onChange={(e) => updateRow(i, { product_id: e.target.value })}
                  >
                    <option value="">Choose a product</option>
                    {products.map((prod) => (
                      <option key={prod.id} value={prod.id}>
                        {prod.title} · ₹{Math.round(prod.sale_price)}/{prod.unit_label || prod.pack_size || "pack"}
                      </option>
                    ))}
                  </select>
                  <input
                    className={inputClass}
                    inputMode="decimal"
                    aria-label="Quantity"
                    value={row.quantity}
                    onChange={(e) => updateRow(i, { quantity: e.target.value })}
                  />
                  <span className="text-right text-sm text-gray-700">
                    {lineTotal > 0 ? rupees(lineTotal) : "—"}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeRow(i)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"
                    aria-label="Remove product"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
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
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm hover:bg-gray-50"
          >
            <Plus size={16} /> Add product
          </button>
          <button
            type="button"
            onClick={scaleToPrice}
            disabled={!hasContents || target <= 0}
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm hover:bg-gray-50 disabled:opacity-50"
          >
            <Wand2 size={16} /> Scale quantities to price
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm">
            Discount on individual prices
            <select
              className={inputClass}
              value={form.discount_pct}
              onChange={(e) => setForm({ ...form, discount_pct: Number(e.target.value) })}
            >
              <option value={0}>No discount</option>
              <option value={2}>2% below</option>
              <option value={3}>3% below</option>
              <option value={5}>5% below</option>
            </select>
          </label>
          <div className="flex items-end sm:col-span-2">
            <button
              type="button"
              disabled={!hasContents}
              onClick={() =>
                setForm({ ...form, price: String(Math.round(contents * (1 - form.discount_pct / 100))) })
              }
              className="rounded-lg border px-3 py-2 text-sm hover:bg-gray-50 disabled:opacity-50"
            >
              {hasContents
                ? `Use suggested price ₹${Math.round(contents * (1 - form.discount_pct / 100))}`
                : "Add products to suggest a price"}
            </button>
          </div>
        </div>

        <div
          className={`rounded-lg p-3 text-sm ${
            !hasContents
              ? "bg-gray-50 text-gray-600"
              : fits
                ? "bg-green-50 text-green-800"
                : "bg-amber-50 text-amber-900"
          }`}
        >
          {!hasContents
            ? "Add products to see the contents value."
            : `Individual items ${rupees(contents)} · Combo price ${rupees(target)} · ${savingText(contents, target)}`}
        </div>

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
          combos.map((c) => {
            return (
              <div
                key={c.id}
                className="flex flex-wrap items-center gap-3 border-t p-4 first:border-t-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {c.name} <span className="text-gray-600">· {rupees(c.price)}</span>
                  </p>
                  <p className="text-xs text-gray-600">
                    {c.items.length} products · individual {rupees(c.contents_value)} ·{" "}
                    {c.discount_pct > 0 ? `${c.discount_pct}% below individual prices` : "No discount"}
                  </p>
                  <p className="mt-1 text-xs text-gray-500">
                    {c.items
                      .map((i) => `${i.product?.title ?? "Removed product"} × ${i.quantity}`)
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
                <button
                  type="button"
                  onClick={() => remove(c)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-red-50 hover:text-red-700"
                  aria-label="Delete combo"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
