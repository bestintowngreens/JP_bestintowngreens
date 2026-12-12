import { friendlyError } from "../../lib/errorMessage";
import { useEffect, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { api } from "../../lib/api";
import ImageManager, { hasPendingUploads } from "../../components/product-form/ImageManager";
import { validateProductPricing, validateShippingAndReturns } from "../../lib/productValidation";
import { ImageSlot } from "../../lib/types";

interface CategoryOption {
  id: string;
  name: string;
}

const slugify = (s: string) =>
  s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export default function SellerProductForm() {
  const { id } = useParams();
  const isEditMode = !!id;
  const navigate = useNavigate();

  const [categories, setCategories] = useState<CategoryOption[]>([]);

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [mrp, setMrp] = useState("");
  const [salePrice, setSalePrice] = useState("");
  const [unitLabel, setUnitLabel] = useState("pack");
  const [packSize, setPackSize] = useState("");
  const [stockTotal, setStockTotal] = useState("");
  const [dispatchHours, setDispatchHours] = useState("0");
  const [shippingCharge, setShippingCharge] = useState("0");
  const [isReturnable, setIsReturnable] = useState(false);
  const [returnWindowDays, setReturnWindowDays] = useState("7");
  const [returnPolicy, setReturnPolicy] = useState("");
  const [images, setImages] = useState<ImageSlot[]>([]);

  const [loadingProduct, setLoadingProduct] = useState(isEditMode);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    api.get("/categories").then((res) => setCategories(res.data));
  }, []);

  useEffect(() => {
    if (!isEditMode) return;
    api
      .get(`/seller/products/${id}`)
      .then((res) => {
        const p = res.data;
        setTitle(p.title);
        setSlug(p.slug);
        setSlugManuallyEdited(true);
        setDescription(p.description || "");
        setCategoryId(p.category_id);
        setMrp(String(p.mrp));
        setSalePrice(String(p.sale_price));
        setUnitLabel(p.unit_label || "pack");
        setPackSize(p.pack_size || "");
        setStockTotal(String(p.stock_total));
        setDispatchHours(String(p.dispatch_hours ?? 48));
        setShippingCharge(String(p.shipping_charge ?? 0));
        setIsReturnable(p.is_returnable ?? true);
        setReturnWindowDays(String(p.return_window_days ?? 7));
        setReturnPolicy(p.return_policy || "");
        const urls = (p.product_images || []).map((img: any) => img.url);
        setImages(urls.map((url: string, i: number) => ({ id: `existing-${i}`, url, uploading: false })));
      })
      .catch((err: any) => {
        setMessage({ type: "error", text: friendlyError(err, "Product not found.") });
      })
      .finally(() => setLoadingProduct(false));
  }, [id, isEditMode]);

  const handleTitleChange = (value: string) => {
    setTitle(value);
    if (!slugManuallyEdited) setSlug(slugify(value));
  };

  const handleSubmit = async () => {
    setMessage(null);

    if (!title.trim() || !slug.trim() || !categoryId || !mrp || !salePrice || !stockTotal) {
      setMessage({ type: "error", text: "Fill in title, category, MRP, sale price, and stock." });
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
        text: "Enter the platform delivery charge. Use 0 during the pilot unless operations sets a fee.",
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

    setSaving(true);
    try {
      const proposed_data: Record<string, any> = {
        title: title.trim(),
        slug: slug.trim(),
        description: description.trim() || null,
        category_id: categoryId,
        mrp: parseFloat(mrp),
        sale_price: parseFloat(salePrice),
        unit_label: unitLabel,
        pack_size: packSize.trim() || null,
        stock_total: parseInt(stockTotal, 10),
        dispatch_hours: parseInt(dispatchHours, 10) || 48,
        shipping_charge: parseFloat(shippingCharge),
        is_returnable: isReturnable,
        return_policy: isReturnable
          ? returnPolicy.trim() || null
          : "No returns or exchanges on this item",
        return_window_days: isReturnable ? parseInt(returnWindowDays, 10) || 7 : 7,
        image_urls: images.filter((img) => img.url).map((img) => img.url as string),
      };

      if (isEditMode) {
        await api.put(`/seller/products/${id}`, {
          change_type: "edit",
          proposed_data,
        });
        setMessage({
          type: "success",
          text: "Edit submitted — it'll go live once an admin reviews it.",
        });
      } else {
        await api.post("/seller/products", { proposed_data });
        setMessage({
          type: "success",
          text: "Submitted for approval — you'll see it under My Products as \"pending\" until an admin reviews it.",
        });
        setTimeout(() => navigate("/seller/products"), 1200);
      }
    } catch (err: any) {
      setMessage({ type: "error", text: friendlyError(err, "Something went wrong.") });
    } finally {
      setSaving(false);
    }
  };

  if (loadingProduct) {
    return (
      <div className="flex justify-center py-16">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-pink border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="max-w-2xl">
      <div className="mb-1 flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold text-ink">
          {isEditMode ? "Edit Product" : "Add Product"}
        </h1>
        {!isEditMode && (
          <Link to="/seller/products/bulk" className="font-body text-xs font-semibold text-pink">
            Uploading many? Try CSV bulk upload →
          </Link>
        )}
      </div>
      <p className="mb-6 font-body text-xs text-muted">
        {isEditMode
          ? "Changes to a live product go to an admin for review before they show on the site — except a plain price decrease, which applies right away."
          : "New products stay hidden until an admin approves them."}
      </p>

      {message && (
        <div
          className={`mb-5 rounded-md p-3 font-body text-sm ${
            message.type === "success" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="space-y-5">
        <div>
          <label className="mb-1 block font-body text-xs font-semibold text-ink/60">Title</label>
          <input
            value={title}
            onChange={(e) => handleTitleChange(e.target.value)}
            className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
            placeholder="e.g. Fresh tomatoes / Homemade murukku"
          />
        </div>

        <div>
          <label className="mb-1 block font-body text-xs font-semibold text-ink/60">
            URL slug {!isEditMode && "(auto-filled from title, editable)"}
          </label>
          <input
            value={slug}
            onChange={(e) => {
              setSlug(slugify(e.target.value));
              setSlugManuallyEdited(true);
            }}
            disabled={isEditMode}
            className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm disabled:bg-panel disabled:text-muted"
          />
          {isEditMode && (
            <p className="mt-1 font-body text-[11px] text-muted">
              Slug can't be changed after a product is live — it would break existing links.
            </p>
          )}
        </div>

        <div>
          <label className="mb-1 block font-body text-xs font-semibold text-ink/60">Description</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
          />
        </div>

        <div>
          <label className="mb-1 block font-body text-xs font-semibold text-ink/60">Category</label>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
          >
            <option value="">Select a category</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink/60">MRP (₹)</label>
            <input
              value={mrp}
              onChange={(e) => setMrp(e.target.value)}
              type="number"
              min="0"
              className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink/60">Sale Price (₹)</label>
            <input
              value={salePrice}
              onChange={(e) => setSalePrice(e.target.value)}
              type="number"
              min="0"
              className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink/60">Stock</label>
            <input
              value={stockTotal}
              onChange={(e) => setStockTotal(e.target.value)}
              type="number"
              min="0"
              className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
            />
          </div>
        </div>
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
            Preparation lead time (hours)
          </label>
          <input
            value={dispatchHours}
            onChange={(e) => setDispatchHours(e.target.value)}
            type="number"
            min="0"
            className="w-40 rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
          />
        </div>

        <div className="rounded-md border border-ink/10 bg-panel/40 p-4">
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
              className="w-40 rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
            />
            <p className="mt-1 font-body text-[11px] text-muted">
              Required. Enter 0 only if you agree to ship this product free; you then bear the delivery cost.
              Charged once per order even if a customer buys several items from you — not per item.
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
            <div className="mt-3 space-y-3">
              <div>
                <label className="mb-1 block font-body text-xs font-semibold text-ink/60">
                  Return window (days)
                </label>
                <input
                  value={returnWindowDays}
                  onChange={(e) => setReturnWindowDays(e.target.value)}
                  type="number"
                  min="0"
                  className="w-28 rounded-md border border-ink/15 px-3 py-2.5 font-body text-sm"
                />
              </div>
              <div>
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
              Customers won't be able to request a return or exchange for this item — this is
              enforced on checkout, not just shown as a label.
            </p>
          )}
        </div>

        <ImageManager
          images={images}
          onChange={setImages}
          uploadUrl="/seller/products/upload-image"
          label="Photos"
          helperText='JPG, PNG, or WEBP, up to 5MB each. The first photo becomes the main image — drag files here or click "Add photo".'
        />


        <div className="flex gap-3 pt-2">
          <button
            onClick={handleSubmit}
            disabled={saving || hasPendingUploads(images)}
            className="rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white disabled:opacity-50"
          >
            {saving ? "Submitting..." : isEditMode ? "Submit changes" : "Submit for approval"}
          </button>
          <button
            onClick={() => navigate("/seller/products")}
            className="rounded-full border border-ink/15 px-6 py-2.5 font-body text-sm font-semibold text-ink"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
