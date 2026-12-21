import BroadcastPanel from "../../components/admin/BroadcastPanel";
import { FormEvent, useEffect, useState } from "react";
import { Megaphone, Trash2 } from "lucide-react";
import { useToast } from "../../components/admin/Toast";
import { adminApi } from "../../lib/adminApi";
import { friendlyError } from "../../lib/errorMessage";

interface Promo {
  id: string;
  title: string;
  subtitle: string | null;
  button_text: string;
  image_url: string | null;
  mobile_image_url: string | null;
  product_slug: string | null;
  combo_id: string | null;
  link_to: string | null;
  starts_at: string | null;
  ends_at: string | null;
  sort_order: number;
  is_active: boolean;
}

const EMPTY = {
  title: "",
  subtitle: "",
  button_text: "Shop now",
  link_kind: "product",
  link_path: "",
  category_slug: "",
  product_slug: "",
  combo_id: "",
  starts_at: "",
  ends_at: "",
  sort_order: "0",
};

function ComboPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [combos, setCombos] = useState<{ id: string; name: string; is_active: boolean }[]>([]);
  useEffect(() => {
    adminApi
      .get<{ items: { id: string; name: string; is_active: boolean }[] }>("/admin/combos")
      .then((r) => setCombos(r.data.items.filter((c) => c.is_active)))
      .catch(() => setCombos([]));
  }, []);
  return (
    <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">None (use a product link below)</option>
      {combos.map((c) => (
        <option key={c.id} value={c.id}>
          Combo: {c.name}
        </option>
      ))}
    </select>
  );
}

function statusOf(p: Promo) {
  const now = Date.now();
  if (!p.is_active) return { label: "Off", tone: "bg-gray-100 text-gray-600" };
  if (p.starts_at && new Date(p.starts_at).getTime() > now)
    return { label: "Scheduled", tone: "bg-amber-100 text-amber-800" };
  if (p.ends_at && new Date(p.ends_at).getTime() <= now)
    return { label: "Ended", tone: "bg-gray-100 text-gray-600" };
  return { label: "Live", tone: "bg-green-100 text-green-800" };
}

const inputClass = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";

export default function AdminPromotions() {
  const toast = useToast();
  const [items, setItems] = useState<Promo[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.get<{ items: Promo[] }>("/admin/promotions");
      setItems(data.items ?? []);
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't load banners"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const liveCount = items.filter((p) => statusOf(p).label === "Live").length;

  const PAGE_OPTIONS = [
    { path: "/shop", label: "Shop (all products)" },
    { path: "/search", label: "Search" },
    { path: "/support", label: "Support" },
    { path: "/faqs", label: "FAQs" },
    { path: "/returns", label: "Returns" },
    { path: "/shipping", label: "Shipping" },
    { path: "/about", label: "About us" },
    { path: "/contact", label: "Contact" },
  ];
  const [categories, setCategories] = useState<{ slug: string; name: string }[]>([]);
  useEffect(() => {
    adminApi
      .get<{ slug: string; name: string }[]>("/categories")
      .then((r) => setCategories(Array.isArray(r.data) ? r.data : []))
      .catch(() => setCategories([]));
  }, []);

  // The link is always a path inside the site, built from what the admin picked.
  const linkPath = () => {
    if (form.link_kind === "product") return form.product_slug.trim() ? `/product/${form.product_slug.trim()}` : "";
    if (form.link_kind === "combo") return form.combo_id ? `/combo/${form.combo_id}` : "";
    if (form.link_kind === "category") return form.category_slug ? `/category/${form.category_slug}` : "";
    if (form.link_kind === "combos") return "/combos";
    return form.link_path;
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const path = linkPath();
    if (!path) {
      toast.error("Choose where this banner should link.");
      return;
    }
    setSaving(true);
    try {
      await adminApi.post("/admin/promotions", {
        title: path.slice(0, 50),
        subtitle: null,
        button_text: "Shop now",
        link_path: path,
        sort_order: Number(form.sort_order) || 0,
      });
      setForm(EMPTY);
      toast.success("Banner added. Upload its image now; it stays off until it has one.");
      await load();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't add that banner"));
    } finally {
      setSaving(false);
    }
  };

  const handleImage = async (id: string, file: File, slot: "desktop" | "mobile" = "desktop") => {
    setBusyId(id);
    try {
      const body = new FormData();
      body.append("file", file);
      await adminApi.post(`/admin/promotions/${id}/image?slot=${slot}`, body);
      toast.success(slot === "mobile" ? "Mobile image uploaded" : "Desktop image uploaded");
      await load();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't upload that image"));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggle = async (p: Promo) => {
    setBusyId(p.id);
    try {
      await adminApi.patch(`/admin/promotions/${p.id}`, { is_active: !p.is_active });
      toast.success(p.is_active ? "Banner switched off" : "Banner is on");
      await load();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't change that banner"));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (p: Promo) => {
    if (!window.confirm(`Delete the banner "${p.title}"?`)) return;
    setBusyId(p.id);
    try {
      await adminApi.delete(`/admin/promotions/${p.id}`);
      toast.success("Banner deleted");
      await load();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't delete that banner"));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1800px] space-y-6 p-4 md:p-6">
      <BroadcastPanel />
      <header className="flex items-start gap-3">
        <Megaphone className="mt-1 h-6 w-6 text-brand-green" aria-hidden="true" />
        <div>
          <h1 className="text-xl font-bold">Homepage banners</h1>
          <p className="text-sm text-gray-600">
            Up to 3 banners can be live or scheduled at once. Currently live: {liveCount}. Use 1200×400 pixels.
            Phones show the middle of the image, so keep words and logos in the centre. Headlines are limited to
            50 characters and subtext to 60.
          </p>
        </div>
      </header>

      <form onSubmit={handleCreate} className="grid gap-3 rounded-xl border border-gray-200 bg-white p-4 md:grid-cols-2">
        <h2 className="text-sm font-semibold md:col-span-2">Add a banner</h2>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Banner links to</span>
          <select
            className={inputClass}
            value={form.link_kind}
            onChange={(e) => setForm({ ...form, link_kind: e.target.value })}
          >
            <option value="product">A product</option>
            <option value="combo">A combo pack</option>
            <option value="combos">All combo packs (one page)</option>
            <option value="category">A category</option>
            <option value="page">A page (shop, support, FAQs…)</option>
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">
            {form.link_kind === "product" && "Product (its link name)"}
            {form.link_kind === "combo" && "Combo pack"}
            {form.link_kind === "category" && "Category"}
            {form.link_kind === "page" && "Page"}
            {form.link_kind === "combos" && "Opens the page with every combo pack"}
          </span>
          {form.link_kind === "product" && (
            <input
              className={inputClass}
              value={form.product_slug}
              onChange={(e) => setForm({ ...form, product_slug: e.target.value })}
              placeholder="e.g. fresh-potato"
            />
          )}
          {form.link_kind === "combo" && (
            <ComboPicker value={form.combo_id} onChange={(id) => setForm({ ...form, combo_id: id })} />
          )}
          {form.link_kind === "category" && (
            <select
              className={inputClass}
              value={form.category_slug}
              onChange={(e) => setForm({ ...form, category_slug: e.target.value })}
            >
              <option value="">Choose a category</option>
              {categories.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {form.link_kind === "page" && (
            <select
              className={inputClass}
              value={form.link_path}
              onChange={(e) => setForm({ ...form, link_path: e.target.value })}
            >
              <option value="">Choose a page</option>
              {PAGE_OPTIONS.map((o) => (
                <option key={o.path} value={o.path}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Order (0 shows first)</span>
          <input
            type="number"
            min={0}
            max={999}
            className={inputClass}
            value={form.sort_order}
            onChange={(e) => setForm({ ...form, sort_order: e.target.value })}
          />
        </label>
        <div className="rounded-lg bg-brand-green/5 p-3 text-sm text-gray-700 md:col-span-2">
          <p className="font-semibold text-gray-900">Image</p>
          <p>
            Two images per banner. Desktop: 1920 × 600 px. Mobile: 1200 × 480 px. JPG, PNG or WebP, under 1 MB each.
            Keep the main subject in the centre, because the edges are cropped to fit. If no mobile image is set,
            phones use the desktop image. The banner stays off until it has a desktop image.
          </p>
        </div>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {saving ? "Adding…" : "Add banner"}
          </button>
        </div>
      </form>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">All banners</h2>
        {loading && <p className="text-sm text-gray-500">Loading…</p>}
        {!loading && items.length === 0 && (
          <p className="text-sm text-gray-500">No banners yet. Add one above.</p>
        )}
        {items.map((p) => {
          const status = statusOf(p);
          const busy = busyId === p.id;
          return (
            <article key={p.id} className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4 md:flex-row md:items-center">
              {p.image_url ? (
                <img src={p.image_url} alt="" className="h-20 w-full rounded-lg object-cover md:w-44" />
              ) : (
                <div className="flex h-20 w-full items-center justify-center rounded-lg bg-gray-100 text-xs text-gray-500 md:w-44">
                  No image yet
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="truncate font-semibold">{p.title}</h3>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${status.tone}`}>{status.label}</span>
                </div>
                <p className="truncate text-sm text-gray-600">
                  {p.subtitle || "No subtext"} · Button: {p.button_text} · Links to: {p.link_to ?? "nothing"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(["desktop", "mobile"] as const).map((slot) => {
                  const has = slot === "desktop" ? p.image_url : p.mobile_image_url;
                  return (
                    <label key={slot} className="cursor-pointer rounded-lg border border-gray-300 px-3 py-1.5 text-sm">
                      {slot === "desktop" ? "Desktop" : "Mobile"} image · {has ? "replace" : "upload"}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        disabled={busy}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleImage(p.id, file, slot);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  );
                })}
                <button
                  type="button"
                  disabled={busy || (!p.is_active && !p.image_url)}
                  onClick={() => handleToggle(p)}
                  title={!p.is_active && !p.image_url ? "Upload an image first" : undefined}
                  className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-50"
                >
                  {p.is_active ? "Switch off" : "Switch on"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleDelete(p)}
                  aria-label={`Delete ${p.title}`}
                  className="rounded-lg border border-red-200 p-2 text-red-600 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}
