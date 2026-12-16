import { friendlyError } from "../../lib/errorMessage";
import { useEffect, useState } from "react";
import BrandedLoader from "../../components/BrandedLoader";
import { useParams, useNavigate } from "react-router-dom";
import { adminApi } from "../../lib/adminApi";
import ImageManager, { hasPendingUploads } from "../../components/product-form/ImageManager";
import CsvImportPanel from "../../components/product-form/CsvImportPanel";
import { validateProductPricing, validateShippingAndReturns } from "../../lib/productValidation";
import { ImageSlot } from "../../lib/types";

interface Category {
  id: string;
  name: string;
  slug: string;
}

const slugify = (s: string) =>
  s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

export default function AdminProductForm() {
  const { id } = useParams(); // present only on /admin/products/:id/edit
  const isEditMode = !!id;
  const navigate = useNavigate();

  const [categories, setCategories] = useState<Category[]>([]);
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [mrp, setMrp] = useState("");
  const [salePrice, setSalePrice] = useState("");
  const [marketPrice, setMarketPrice] = useState("");
  const [markupPct, setMarkupPct] = useState("");
  const [useDefaultMarkup, setUseDefaultMarkup] = useState(true);
  const [defaultMarkup, setDefaultMarkup] = useState(42);
  const [approving, setApproving] = useState(false);
  const [stockHistory, setStockHistory] = useState<
    { field: string; before_qty: number; after_qty: number; change: number; source: string; changed_at: string }[]
  >([]);

  const loadStockHistory = () => {
    if (!id) return;
    adminApi
      .get<{ items: typeof stockHistory }>(`/admin/products/${id}/stock-history`)
      .then((r) => setStockHistory(r.data.items ?? []))
      .catch(() => {});
  };
  const [unitLabel, setUnitLabel] = useState("pack");
  const [packSize, setPackSize] = useState("");
  const [stockTotal, setStockTotal] = useState("50");

  useEffect(() => {
    loadStockHistory();
  }, [id]);

  useEffect(() => {
    adminApi
      .get<{ default_markup_pct: number }>("/admin/pricing-settings")
      .then((r) => setDefaultMarkup(r.data.default_markup_pct))
      .catch(() => {});
  }, []);

  // Same rule as the server: market price x (1 + markup), whole rupees, half up.
  const liveMarkup = useDefaultMarkup ? defaultMarkup : parseFloat(markupPct) || 0;
  const liveMarket = parseFloat(marketPrice);
  const liveSuggested = liveMarket > 0 ? Math.round((liveMarket * (100 + liveMarkup)) / 100) : null;

  // Approve = set the selling price to the suggested one. The server records who did it.
  const approveSuggested = async () => {
    if (liveSuggested == null || !id) return;
    setApproving(true);
    try {
      await adminApi.patch(`/admin/products/${id}`, { sale_price: liveSuggested });
      setSalePrice(String(liveSuggested));
      setMessage({ type: "success", text: `Selling price set to ₹${liveSuggested}.` });
    } catch {
      setMessage({ type: "error", text: "Couldn't approve that price. Check it is not above the MRP, then try again." });
    } finally {
      setApproving(false);
    }
  };
  const [stockRemaining, setStockRemaining] = useState(""); // edit mode only
  const [dispatchHours, setDispatchHours] = useState("0");
  const [isActive, setIsActive] = useState(true); // edit mode only
  const [shippingCharge, setShippingCharge] = useState("0");
  const [isReturnable, setIsReturnable] = useState(false);
  const [returnWindowDays, setReturnWindowDays] = useState("7");
  const [returnPolicy, setReturnPolicy] = useState("");
  const [images, setImages] = useState<ImageSlot[]>([]);

  const [loadingProduct, setLoadingProduct] = useState(isEditMode);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    adminApi.get<Category[]>("/admin/categories").then((res) => {
      setCategories(res.data);
      if (!isEditMode && res.data[0]) setCategoryId(res.data[0].id);
    });
  }, []);

  const handleCreateCategory = async () => {
    const name = newCategoryName.trim();
    if (!name) return;
    setCreatingCategory(true);
    setCategoryError(null);
    try {
      const res = await adminApi.post<Category>("/admin/categories", { name });
      const created = res.data;
      // find-or-create on the backend — might be a category that already
      // existed (someone else just added a new food category), so only add it to
      // the local list if it isn't there yet.
      setCategories((prev) => (prev.some((c) => c.id === created.id) ? prev : [...prev, created]));
      setCategoryId(created.id);
      setNewCategoryName("");
      setAddingCategory(false);
    } catch (err: any) {
      setCategoryError(friendlyError(err, "Couldn't create that category"));
    } finally {
      setCreatingCategory(false);
    }
  };

  // Pre-fill the form when editing an existing product — including
  // photos and pack size, all now returned by
  // GET /admin/products/{id} and all now editable via the same PATCH
  // this form already submits (previously these three were dropped
  // entirely on edit, with a note telling admins to use Supabase
  // directly for them).
  useEffect(() => {
    if (!isEditMode) return;
    adminApi.get(`/admin/products/${id}`).then((res) => {
      const p = res.data;
      setTitle(p.title);
      setSlug(p.slug);
      setSlugTouched(true);
      setDescription(p.description || "");
      setCategoryId(p.category_id || "");
      setMrp(String(p.mrp));
      setSalePrice(String(p.sale_price));
      setMarketPrice(p.market_price != null ? String(p.market_price) : "");
      setMarkupPct(p.markup_pct != null ? String(p.markup_pct) : "");
      setUseDefaultMarkup(p.markup_pct == null);
      setUnitLabel(p.unit_label || "pack");
      setPackSize(p.pack_size || "");
      setStockTotal(String(p.stock_total));
      setStockRemaining(String(p.stock_remaining));
      setDispatchHours(String(p.dispatch_hours));
      setIsActive(p.is_active);
      setShippingCharge(String(p.shipping_charge ?? 0));
      setIsReturnable(p.is_returnable ?? true);
      setReturnWindowDays(String(p.return_window_days ?? 7));
      setReturnPolicy(p.return_policy || "");
      const urls = (p.product_images || []).map((img: { url: string }) => img.url);
      setImages(urls.map((url: string, i: number) => ({ id: `existing-${i}`, url, uploading: false })));
      setLoadingProduct(false);
    });
  }, [id]);

  useEffect(() => {
    if (!isEditMode && !slugTouched) setSlug(slugify(title));
  }, [title, slugTouched, isEditMode]);

  const resetForm = () => {
    setTitle("");
    setSlug("");
    setSlugTouched(false);
    setDescription("");
    setMrp("");
    setSalePrice("");
    setUnitLabel("pack");
    setPackSize("");
    setDispatchHours("0");
    setStockTotal("50");
    setShippingCharge("0");
    setIsReturnable(false);
    setReturnWindowDays("7");
    setReturnPolicy("");
    setImages([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);

    if (!title || !categoryId || !mrp || !salePrice) {
      setMessage({ type: "error", text: "Fill in title, category, MRP, and sale price." });
      return;
    }
    const pricingError = validateProductPricing(parseFloat(mrp), parseFloat(salePrice));
    if (pricingError) {
      setMessage({ type: "error", text: pricingError });
      return;
    }
    if (shippingCharge.trim() === "" || Number.isNaN(parseFloat(shippingCharge))) {
      setMessage({
        type: "error",
        text: "Enter a delivery charge. Use 0 during the pilot unless platform operations sets a charge.",
      });
      return;
    }
    const shippingError = validateShippingAndReturns(
      parseFloat(shippingCharge),
      isReturnable,
      parseInt(returnWindowDays, 10) || 0
    );
    if (shippingError) {
      setMessage({ type: "error", text: shippingError });
      return;
    }
    if (hasPendingUploads(images)) {
      setMessage({ type: "error", text: "Wait for your photos to finish uploading." });
      return;
    }

    setSubmitting(true);
    try {
      if (isEditMode) {
        await adminApi.patch(`/admin/products/${id}`, {
          title,
          description: description || null,
          category_id: categoryId,
          mrp: parseFloat(mrp),
          sale_price: parseFloat(salePrice),
          unit_label: unitLabel,
          pack_size: packSize.trim() || null,
          stock_total: parseInt(stockTotal, 10),
          stock_remaining: parseInt(stockRemaining, 10),
          dispatch_hours: parseInt(dispatchHours, 10),
          is_active: isActive,
          shipping_charge: parseFloat(shippingCharge),
          is_returnable: isReturnable,
          return_policy: isReturnable ? returnPolicy.trim() || null : "No returns or exchanges on this item",
          return_window_days: isReturnable ? parseInt(returnWindowDays, 10) || 7 : 7,
          image_urls: images.filter((img) => img.url).map((img) => img.url as string),
          market_price: marketPrice.trim() ? parseFloat(marketPrice) : undefined,
          markup_pct: useDefaultMarkup || !markupPct.trim() ? undefined : parseFloat(markupPct),
          use_default_markup: useDefaultMarkup,
        });
        setMessage({ type: "success", text: "Saved." });
        loadStockHistory();
      } else {
        const res = await adminApi.post("/admin/products", {
          title,
          slug,
          description: description || null,
          category_id: categoryId,
          mrp: parseFloat(mrp),
          sale_price: parseFloat(salePrice),
          unit_label: unitLabel,
          pack_size: packSize.trim() || null,
          stock_total: parseInt(stockTotal, 10),
          dispatch_hours: parseInt(dispatchHours, 10),
          shipping_charge: parseFloat(shippingCharge),
          is_returnable: isReturnable,
          return_policy: isReturnable ? returnPolicy.trim() || null : "No returns or exchanges on this item",
          return_window_days: isReturnable ? parseInt(returnWindowDays, 10) || 7 : 7,
          image_urls: images.filter((img) => img.url).map((img) => img.url as string),
        });
        setMessage({ type: "success", text: `Created "${res.data.slug}" — live on the site now.` });
        resetForm();
      }
    } catch (err: any) {
      setMessage({ type: "error", text: friendlyError(err, "Something went wrong.") });
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingProduct) {
    return <BrandedLoader label="Loading product..." />;
  }

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-4 font-display text-2xl font-bold text-ink">
        {isEditMode ? "Edit product" : "Add a product"}
      </h1>

      {!isEditMode && (
        <div className="mb-8">
          <CsvImportPanel apiBase="/admin" />
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label className="mb-1 block font-body text-xs font-semibold text-ink/60">Title</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
            placeholder="Fresh tomatoes"
          />
        </div>

        {!isEditMode && (
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink/60">
              Slug (URL) — auto-filled, edit if needed
            </label>
            <input
              value={slug}
              onChange={(e) => {
                setSlug(slugify(e.target.value));
                setSlugTouched(true);
              }}
              className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-mono text-sm"
            />
          </div>
        )}

        <div>
          <label className="mb-1 block font-body text-xs font-semibold text-ink/60">
            Description (optional)
          </label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="block font-body text-xs font-semibold text-ink/60">Category</label>
            {!addingCategory && (
              <button
                type="button"
                onClick={() => setAddingCategory(true)}
                className="font-body text-xs font-semibold text-teal hover:underline"
              >
                + Add category
              </button>
            )}
          </div>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
          >
            {categories.length === 0 && <option value="">No categories yet</option>}
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          {addingCategory && (
            <div className="mt-2 flex items-center gap-2">
              <input
                type="text"
                autoFocus
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleCreateCategory();
                  }
                }}
                placeholder="New category name"
                className="w-full rounded-md border border-ink/15 px-3 py-2 font-body text-sm"
              />
              <button
                type="button"
                onClick={handleCreateCategory}
                disabled={creatingCategory || !newCategoryName.trim()}
                className="shrink-0 rounded-md bg-teal px-3 py-2 font-body text-xs font-semibold text-white disabled:opacity-60"
              >
                {creatingCategory ? "Adding..." : "Add"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddingCategory(false);
                  setNewCategoryName("");
                  setCategoryError(null);
                }}
                className="shrink-0 font-body text-xs font-semibold text-ink/50"
              >
                Cancel
              </button>
            </div>
          )}
          {categoryError && <p className="mt-1 font-body text-xs text-red-600">{categoryError}</p>}
        </div>

        <div className={`grid grid-cols-2 gap-3 ${isEditMode ? "" : "sm:grid-cols-3"}`}>
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink/60">MRP (₹)</label>
            <input
              type="number"
              value={mrp}
              onChange={(e) => setMrp(e.target.value)}
              className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-mono text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink/60">
              Sale price (₹)
            </label>
            <input
              type="number"
              value={salePrice}
              onChange={(e) => setSalePrice(e.target.value)}
              className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-mono text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink/60">
              Total stock
            </label>
            <input
              type="number"
              value={stockTotal}
              min={0}
              inputMode="numeric"
              onFocus={(e) => e.target.select()}
              onChange={(e) => setStockTotal(e.target.value)}
              className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-mono text-sm"
            />
          </div>
          {isEditMode && (
            <div>
              <label className="mb-1 block font-body text-xs font-semibold text-ink/60">
                Stock remaining (restock here)
              </label>
              <input
                type="number"
                value={stockRemaining}
                min={0}
                inputMode="numeric"
                onFocus={(e) => e.target.select()}
                onChange={(e) => setStockRemaining(e.target.value)}
                className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-mono text-sm"
              />
            </div>
          )}
        </div>
        {isEditMode && stockHistory.length > 0 && (
          <div className="rounded-xl border border-border bg-white p-3">
            <p className="mb-2 font-body text-xs font-semibold text-ink/60">Stock history (latest 30)</p>
            <ul className="space-y-1 font-body text-xs">
              {stockHistory.map((m, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span>
                    {m.field === "stock_total" ? "Total stock" : "Remaining stock"}: {m.before_qty} → {m.after_qty}
                  </span>
                  <span className={m.change >= 0 ? "text-green-700" : "text-red-600"}>
                    {m.change > 0 ? "+" : ""}
                    {m.change} · {m.source === "admin" ? "Admin" : "Order or system"} ·{" "}
                    {new Date(m.changed_at).toLocaleString("en-IN")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {isEditMode && (
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-white p-3">
            <div>
              <label className="mb-1 block font-body text-xs font-semibold text-ink/60">Market price (₹, what you pay)</label>
              <input
                type="number"
                value={marketPrice}
                onChange={(e) => setMarketPrice(e.target.value)}
                className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-mono text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block font-body text-xs font-semibold text-ink/60">Markup (%)</label>
              <input
                type="number"
                disabled={useDefaultMarkup}
                value={useDefaultMarkup ? "" : markupPct}
                placeholder={`Default ${defaultMarkup}%`}
                onChange={(e) => setMarkupPct(e.target.value)}
                className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-mono text-sm disabled:bg-ink/5"
              />
              <label className="mt-1 flex items-center gap-2 font-body text-xs text-ink/70">
                <input
                  type="checkbox"
                  checked={useDefaultMarkup}
                  onChange={(e) => setUseDefaultMarkup(e.target.checked)}
                />
                Use the default ({defaultMarkup}%)
              </label>
            </div>
            <div className="col-span-2 flex items-center justify-between gap-3 rounded-lg bg-brand-green/5 p-3">
              <div>
                <p className="font-body text-xs text-ink/60">Suggested selling price</p>
                <p className="font-mono text-lg font-bold">{liveSuggested == null ? "—" : `₹${liveSuggested}`}</p>
                <p className="font-body text-[11px] text-ink/50">Current sale price: ₹{salePrice || "—"}</p>
              </div>
              <button
                type="button"
                onClick={approveSuggested}
                disabled={approving || liveSuggested == null || liveSuggested === Math.round(parseFloat(salePrice) || 0)}
                className="rounded-lg bg-brand-green px-3 py-2 font-body text-sm font-semibold text-white disabled:opacity-40"
              >
                {approving ? "Approving…" : "Approve suggested price"}
              </button>
            </div>
          </div>
        )}
        {mrp && salePrice && !validateProductPricing(parseFloat(mrp) || 0, parseFloat(salePrice) || 0) && (
          <p className="-mt-3 font-body text-[11px] text-green-700">
            {Math.round((1 - parseFloat(salePrice) / parseFloat(mrp)) * 100)}% off MRP
          </p>
        )}

        <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-white p-3">
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink/60">Selling unit</label>
            <select value={unitLabel} onChange={(e) => setUnitLabel(e.target.value)}
              className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm">
              {["kg", "g", "litre", "ml", "piece", "pack", "dozen", "plate"].map((unit) =>
                <option key={unit} value={unit}>{unit}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink/60">Pack / quantity label</label>
            <input value={packSize} onChange={(e) => setPackSize(e.target.value)}
              placeholder="e.g. 500 g, 1 kg"
              className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm" />
          </div>
        </div>

        <div>
          <label className="mb-1 block font-body text-xs font-semibold text-ink/60">
            Preparation lead time
          </label>
          <select
            value={dispatchHours}
            onChange={(e) => setDispatchHours(e.target.value)}
            className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
          >
            <option value="0">Ready for selected delivery slot</option>
            <option value="4">4 hours</option>
            <option value="12">12 hours</option>
            <option value="24">24 hours</option>
            <option value="48">48 hours</option>
            <option value="72">72 hours</option>
          </select>
        </div>

        {isEditMode && (
          <div className="rounded-card bg-white p-4">
            <label className="flex items-center gap-2 font-body text-sm font-medium text-ink">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              Published (visible on the storefront)
            </label>
          </div>
        )}

        <div className="rounded-card bg-white p-4">
          <h3 className="mb-3 font-body text-sm font-bold text-ink">Local fulfilment</h3>

          <div className="mb-4">
            <label className="mb-1 block font-body text-xs font-semibold text-ink/60">
              Platform delivery charge (₹) <span className="text-pink">*</span>
            </label>
            <input
              value={shippingCharge}
              onChange={(e) => setShippingCharge(e.target.value)}
              type="number"
              min="0"
              step="0.01"
              required
              placeholder="e.g. 49"
              className="w-40 rounded-md border border-ink/15 px-3 py-2.5 font-mono text-sm"
            />
            <p className="mt-1 font-body text-[11px] text-muted">
              Platform-managed delivery charge for the initial pilot. Use 0 unless operations configures a fee.
            </p>
          </div>

          <label className="mb-1 flex items-center gap-2 font-body text-sm font-medium text-ink">
            <input
              type="checkbox"
              checked={isReturnable}
              onChange={(e) => setIsReturnable(e.target.checked)}
            />
            This item can be returned or exchanged
          </label>

          {isReturnable ? (
            <div className="mt-3 flex flex-wrap gap-3">
              <div>
                <label className="mb-1 block font-body text-xs font-semibold text-ink/60">
                  Return window (days)
                </label>
                <input
                  value={returnWindowDays}
                  onChange={(e) => setReturnWindowDays(e.target.value)}
                  type="number"
                  min="0"
                  className="w-28 rounded-md border border-ink/15 px-3 py-2.5 font-mono text-sm"
                />
              </div>
              <div className="min-w-[200px] flex-1">
                <label className="mb-1 block font-body text-xs font-semibold text-ink/60">
                  Return note (optional)
                </label>
                <input
                  value={returnPolicy}
                  onChange={(e) => setReturnPolicy(e.target.value)}
                  placeholder="e.g. Contact support for quality concerns"
                  className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
                />
              </div>
            </div>
          ) : (
            <p className="mt-2 font-body text-[11px] text-muted">
              Customers won't be able to request a return for this item — enforced at request
              time, not just a label.
            </p>
          )}
        </div>

        <ImageManager images={images} onChange={setImages} uploadUrl="/admin/products/upload-image" />


        {message && (
          <p
            className={`font-body text-sm ${
              message.type === "success" ? "text-green-700" : "text-pink"
            }`}
          >
            {message.text}
          </p>
        )}

        <div className="flex gap-3">
          <button
            type="submit"
            disabled={submitting || hasPendingUploads(images)}
            className="flex-1 rounded-full btn-gradient py-3.5 font-body text-sm font-bold text-white disabled:opacity-50"
          >
            {submitting ? "Saving..." : isEditMode ? "Save changes" : "Create product"}
          </button>
          {isEditMode && (
            <button
              type="button"
              onClick={() => navigate("/admin/products")}
              className="rounded-full border border-border px-5 py-3.5 font-body text-sm font-bold text-ink"
            >
              Back to list
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
