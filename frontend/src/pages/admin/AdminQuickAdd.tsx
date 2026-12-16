import { useEffect, useMemo, useState } from "react";
import { adminApi } from "../../lib/adminApi";
import { friendlyError } from "../../lib/errorMessage";
import { useToast } from "../../components/admin/Toast";

interface Category {
  id: string;
  name: string;
}

interface Row {
  title: string;
  unitLabel: string;
  packSize: string;
  marketPrice: string;
  stock: string;
}

const BLANK: Row = { title: "", unitLabel: "kg", packSize: "", marketPrice: "", stock: "50" };
const UNITS = ["kg", "g", "litre", "ml", "piece", "pack", "dozen", "bunch"];
const slugify = (t: string) => t.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Enter many products at once. Each gets a suggested selling price from its market price.
// Products are created unpublished, so you can review them before they go live.
export default function AdminQuickAdd() {
  const toast = useToast();
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [markup, setMarkup] = useState(42);
  const [rows, setRows] = useState<Row[]>([{ ...BLANK }, { ...BLANK }, { ...BLANK }]);
  const [results, setResults] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    adminApi
      .get<Category[]>("/categories")
      .then((r) => setCategories(Array.isArray(r.data) ? r.data : []))
      .catch(() => setCategories([]));
    adminApi
      .get<{ default_markup_pct: number }>("/admin/pricing-settings")
      .then((r) => setMarkup(r.data.default_markup_pct))
      .catch(() => {});
  }, []);

  const suggested = (r: Row) => {
    const m = parseFloat(r.marketPrice);
    return m > 0 ? Math.round((m * (100 + markup)) / 100) : null;
  };

  const filled = useMemo(() => rows.filter((r) => r.title.trim()), [rows]);
  const update = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const saveAll = async () => {
    if (!categoryId) {
      toast.error("Choose a category first.");
      return;
    }
    const todo = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.title.trim());
    if (todo.length === 0) {
      toast.error("Add at least one product name.");
      return;
    }
    setSaving(true);
    const next: Record<number, string> = {};
    let created = 0;
    for (const { r, i } of todo) {
      const price = suggested(r);
      if (price === null) {
        next[i] = "Enter a market price.";
        continue;
      }
      try {
        const res = await adminApi.post<{ id: string }>("/admin/products", {
          title: r.title.trim(),
          slug: slugify(r.title),
          category_id: categoryId,
          mrp: price,
          sale_price: price,
          unit_label: r.unitLabel,
          pack_size: r.packSize.trim() || null,
          stock_total: parseInt(r.stock, 10) || 0,
          dispatch_hours: 0,
          shipping_charge: 0,
          is_returnable: false,
          return_policy: "No returns or exchanges on this item",
          return_window_days: 7,
          image_urls: [],
        });
        const id = res.data.id;
        await adminApi.patch(`/admin/products/${id}`, {
          market_price: parseFloat(r.marketPrice),
          is_active: false,
        });
        next[i] = `Created as unpublished at ₹${price}.`;
        created++;
      } catch (err) {
        next[i] = friendlyError(err, "Couldn't create this product.");
      }
    }
    setResults(next);
    setSaving(false);
    toast.success(`${created} of ${todo.length} created. They are unpublished until you publish them.`);
  };

  return (
    <div className="mx-auto max-w-[1800px] space-y-5 p-4 md:p-6">
      <div>
        <h1 className="font-body text-2xl font-extrabold text-ink">Quick add products</h1>
        <p className="mt-1 font-body text-sm text-ink/60">
          Type many products at once. The selling price is the market price plus the default markup ({markup}%).
        </p>
      </div>

      <div className="max-w-md">
        <label className="mb-1 block font-body text-sm font-semibold text-ink/70" htmlFor="qa-category">
          Category for these products
        </label>
        <select
          id="qa-category"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
        >
          <option value="">Choose a category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-white">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-ink/5 text-left font-body text-xs font-semibold text-ink/60">
            <tr>
              <th className="p-2">Product name</th>
              <th className="p-2">Unit</th>
              <th className="p-2">Pack size</th>
              <th className="p-2">Market price (₹)</th>
              <th className="p-2">Suggested price (₹)</th>
              <th className="p-2">Stock</th>
              <th className="p-2">Result</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t">
                <td className="p-2">
                  <input
                    value={r.title}
                    onChange={(e) => update(i, { title: e.target.value })}
                    className="w-full rounded-md border border-ink/15 px-2 py-1.5"
                  />
                </td>
                <td className="p-2">
                  <select
                    value={r.unitLabel}
                    onChange={(e) => update(i, { unitLabel: e.target.value })}
                    className="rounded-md border border-ink/15 px-2 py-1.5"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="p-2">
                  <input
                    value={r.packSize}
                    placeholder="e.g. 500 g"
                    onChange={(e) => update(i, { packSize: e.target.value })}
                    className="w-28 rounded-md border border-ink/15 px-2 py-1.5"
                  />
                </td>
                <td className="p-2">
                  <input
                    type="number"
                    min={0}
                    value={r.marketPrice}
                    onChange={(e) => update(i, { marketPrice: e.target.value })}
                    className="w-28 rounded-md border border-ink/15 px-2 py-1.5 font-mono"
                  />
                </td>
                <td className="p-2 font-mono font-semibold">{suggested(r) ?? "—"}</td>
                <td className="p-2">
                  <input
                    type="number"
                    min={0}
                    value={r.stock}
                    onChange={(e) => update(i, { stock: e.target.value })}
                    className="w-24 rounded-md border border-ink/15 px-2 py-1.5 font-mono"
                  />
                </td>
                <td className="p-2 text-xs text-ink/70">{results[i] ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setRows((rs) => [...rs, { ...BLANK }])}
          className="rounded-lg border border-ink/20 px-4 py-2 font-body text-sm font-semibold text-ink"
        >
          Add a row
        </button>
        <button
          type="button"
          onClick={saveAll}
          disabled={saving || filled.length === 0}
          className="rounded-lg bg-brand-green px-4 py-2 font-body text-sm font-semibold text-white disabled:opacity-40"
        >
          {saving ? "Creating…" : `Create ${filled.length || ""} product${filled.length === 1 ? "" : "s"}`}
        </button>
      </div>
    </div>
  );
}
