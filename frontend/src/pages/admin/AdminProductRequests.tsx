import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import BrandedLoader from "../../components/BrandedLoader";
import EmptyState from "../../components/admin/EmptyState";
import { useToast } from "../../components/admin/Toast";
import { adminApi } from "../../lib/adminApi";
import { Check, X, PlusCircle, Pencil, Tag, ClipboardList, Trash2, RotateCcw } from "lucide-react";

interface CurrentProduct {
  id: string;
  title: string;
  slug: string;
  sale_price: number;
  mrp: number;
  stock_total: number;
  is_active: boolean;
  approval_status: string;
}

interface ChangeRequest {
  id: string;
  product_id: string | null;
  seller_id: string;
  seller_business_name: string;
  change_type: "new" | "edit" | "price_change" | string;
  proposed_data: Record<string, any>;
  status: string;
  admin_notes: string | null;
  created_at: string;
  current_product: CurrentProduct | null;
}

type TypeFilter = "all" | "new" | "edit" | "price_change" | "delete";

// Human labels for the raw proposed_data keys — sellers' payloads use DB
// column names, which aren't what an admin skimming a diff wants to read.
const FIELD_LABELS: Record<string, string> = {
  title: "Title",
  description: "Description",
  category_id: "Category",
  mrp: "MRP",
  sale_price: "Sale price",
  stock_total: "Stock",
  dispatch_hours: "Dispatch time (hrs)",
  brand: "Brand",
  unit_label: "Unit",
  pack_size: "Pack size",
  food_description: "Food description",
  ingredients: "Ingredients",
  allergen_info: "Allergen info",
  best_before_text: "Best before",
  preparation_minutes: "Preparation time (min)",
  country_of_origin: "Country of origin",
  weight_kg: "Weight (kg)",
  return_policy: "Return policy",
  is_flash_deal: "Flash deal",
  flash_deal_ends_at: "Flash deal ends",
  cod_available: "COD available",
  is_returnable: "Returnable",
  shipping_charge: "Shipping charge",
  return_window_days: "Return window (days)",
  slug: "Slug",
  image_urls: "Images",
};

// Fields too heavy or not meaningful to diff inline (rendered as a plain
// mention instead, or skipped entirely).
const SKIP_DIFF_FIELDS = new Set(["image_urls"]);

function formatValue(key: string, value: any): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (key === "sale_price" || key === "mrp" || key === "shipping_charge") return `₹${value}`;
  return String(value);
}

const TYPE_META: Record<string, { label: string; icon: typeof PlusCircle; color: string }> = {
  new: { label: "New product", icon: PlusCircle, color: "bg-teal/10 text-teal" },
  // NOTE: was bg-gold/15 and bg-purple/15 — both of those brand tokens
  // are aliased to #141414 (near-black) in tailwind.config.js ("gold
  // reserved only for star ratings... purple: structure, not directly
  // used"), so these two badges were rendering as flat dark-gray instead
  // of distinct colors. These are genuinely distinct standard colors
  // instead — not a semantic success/warning/danger status (that's what
  // StatusBadge is for), just three categories that need to look different
  // from each other at a glance.
  edit: { label: "Edit request", icon: Pencil, color: "bg-blue-100 text-blue-700" },
  price_change: { label: "Price change", icon: Tag, color: "bg-violet-100 text-violet-700" },
  delete: { label: "Delete request", icon: Trash2, color: "bg-red-100 text-red-700" },
};

function RequestCard({ request, onReviewed }: { request: ChangeRequest; onReviewed: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeAction, setActiveAction] = useState<null | "reject" | "revision">(null);

  const meta = TYPE_META[request.change_type] || TYPE_META.edit;
  const Icon = meta.icon;
  const title = request.current_product?.title || request.proposed_data.title || "Untitled product";

  const approve = async () => {
    setBusy(true);
    try {
      await adminApi.put(`/admin/sellers/products/requests/${request.id}/approve`);
      toast.success(request.change_type === "delete" ? `"${title}" removed.` : `"${title}" approved.`);
      onReviewed();
    } catch (err: any) {
      // A 409 here means someone else (another admin, or a concurrent
      // reject/approve) already decided this request — see the CAS guard
      // in admin_sellers.py. Show that real reason rather than a generic
      // failure message.
      toast.error(err?.response?.data?.detail || "Couldn't approve that request — try again.");
      onReviewed();
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    if (!note.trim()) return;
    setBusy(true);
    try {
      await adminApi.put(
        `/admin/sellers/products/requests/${request.id}/reject?admin_notes=${encodeURIComponent(note)}`
      );
      toast.success(`"${title}" rejected.`);
      onReviewed();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Couldn't reject that request — try again.");
    } finally {
      setBusy(false);
    }
  };

  const requestRevision = async () => {
    if (!note.trim()) return;
    setBusy(true);
    try {
      await adminApi.put(
        `/admin/sellers/products/requests/${request.id}/request-revision?admin_notes=${encodeURIComponent(note)}`
      );
      toast.success(`Sent "${title}" back to the seller for revision.`);
      onReviewed();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Couldn't request a revision — try again.");
    } finally {
      setBusy(false);
    }
  };

  // For edits/price-changes, only show fields that actually changed —
  // a seller's proposed_data can carry unrelated untouched fields too.
  const diffRows =
    request.change_type === "new"
      ? Object.entries(request.proposed_data).filter(([k]) => !SKIP_DIFF_FIELDS.has(k))
      : Object.entries(request.proposed_data).filter(([k, v]) => {
          if (SKIP_DIFF_FIELDS.has(k)) return false;
          const before = request.current_product ? (request.current_product as any)[k] : undefined;
          return before === undefined || String(before) !== String(v);
        });

  return (
    <div className="rounded-card border border-border bg-white p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="mb-1 flex items-center gap-2">
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-body text-[11px] font-bold ${meta.color}`}>
              <Icon size={12} />
              {meta.label}
            </span>
            <span className="font-body text-[11px] text-muted">
              {new Date(request.created_at).toLocaleDateString()}
            </span>
          </div>
          <p className="font-body text-sm font-semibold text-ink">{title}</p>
          <p className="font-body text-xs text-muted">{request.seller_business_name}</p>
        </div>
        {request.current_product && (
          <Link
            to={`/admin/products/${request.current_product.id}/edit`}
            className="font-body text-xs font-semibold text-pink hover:underline"
          >
            View product
          </Link>
        )}
      </div>

      {request.change_type === "delete" && (
        <p className="mb-3 font-body text-xs text-ink">
          The seller asked to remove this product. Approving erases it permanently (or unpublishes it if it has past orders).
        </p>
      )}

      {diffRows.length > 0 && (
        <div className="mb-3 divide-y divide-border rounded-md border border-border">
          {diffRows.map(([key, value]) => {
            const before = request.current_product ? (request.current_product as any)[key] : undefined;
            const label = FIELD_LABELS[key] || key;
            return (
              <div key={key} className="flex items-center justify-between gap-3 px-3 py-1.5 font-body text-xs">
                <span className="text-muted">{label}</span>
                <span className="text-right text-ink">
                  {request.change_type !== "new" && before !== undefined && (
                    <span className="text-muted line-through">{formatValue(key, before)} </span>
                  )}
                  <span className="font-semibold">{formatValue(key, value)}</span>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {activeAction ? (
        <div className="space-y-2">
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              activeAction === "reject"
                ? "Reason for rejection (shown to the seller)..."
                : "What needs to change before this can be approved? (shown to the seller)"
            }
            rows={2}
            className="w-full rounded-md border border-border p-2 font-body text-xs text-ink focus:border-ink focus:outline-none"
          />
          <div className="flex gap-2">
            <button
              disabled={busy || !note.trim()}
              onClick={activeAction === "reject" ? reject : requestRevision}
              className="rounded-full bg-pink px-4 py-1.5 font-body text-xs font-bold text-white disabled:opacity-50"
            >
              {activeAction === "reject" ? "Confirm rejection" : "Send back for revision"}
            </button>
            <button
              onClick={() => setActiveAction(null)}
              className="rounded-full border border-border px-4 py-1.5 font-body text-xs font-bold text-ink"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            disabled={busy}
            onClick={approve}
            className="flex items-center gap-1.5 rounded-full bg-teal px-4 py-1.5 font-body text-xs font-bold text-white disabled:opacity-50"
          >
            <Check size={14} />
            Approve
          </button>
          {/* A deletion request has nothing to "revise" — the seller either
              wants it gone or doesn't. Only edit/price_change/new requests
              get the revision option. */}
          {request.change_type !== "delete" && (
            <button
              disabled={busy}
              onClick={() => setActiveAction("revision")}
              className="flex items-center gap-1.5 rounded-full border border-border px-4 py-1.5 font-body text-xs font-bold text-ink hover:bg-panel"
            >
              <RotateCcw size={14} />
              Request revision
            </button>
          )}
          <button
            disabled={busy}
            onClick={() => setActiveAction("reject")}
            className="flex items-center gap-1.5 rounded-full border border-border px-4 py-1.5 font-body text-xs font-bold text-ink hover:bg-panel"
          >
            <X size={14} />
            Reject
          </button>
        </div>
      )}
    </div>
  );
}

export default function AdminProductRequests() {
  const [requests, setRequests] = useState<ChangeRequest[] | null>(null);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");

  const load = () => {
    adminApi.get<ChangeRequest[]>("/admin/sellers/products/pending").then((res) => setRequests(res.data));
  };

  useEffect(load, []);

  const visible = useMemo(() => {
    if (!requests) return [];
    if (typeFilter === "all") return requests;
    return requests.filter((r) => r.change_type === typeFilter);
  }, [requests, typeFilter]);

  if (!requests) return <BrandedLoader label="Loading product requests..." />;

  const counts = {
    all: requests.length,
    new: requests.filter((r) => r.change_type === "new").length,
    edit: requests.filter((r) => r.change_type === "edit").length,
    price_change: requests.filter((r) => r.change_type === "price_change").length,
    delete: requests.filter((r) => r.change_type === "delete").length,
  };

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold text-ink">Product Requests ({requests.length})</h1>
      </div>

      {requests.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="All caught up."
          description="Nothing waiting on review — every seller submission and edit has been handled."
        />
      ) : (
        <>
          <div className="mb-4 flex gap-1.5 rounded-full border border-border bg-white p-1 w-fit">
            {(["all", "new", "edit", "price_change", "delete"] as TypeFilter[]).map((f) => (
              <button
                key={f}
                onClick={() => setTypeFilter(f)}
                className={`rounded-full px-3 py-1.5 font-body text-xs font-bold transition-colors ${
                  typeFilter === f ? "bg-ink text-white" : "text-muted hover:text-ink"
                }`}
              >
                {f === "all" ? "All" : TYPE_META[f]?.label ?? f} ({counts[f]})
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {visible.map((r) => (
              <RequestCard key={r.id} request={r} onReviewed={load} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
