import { useEffect, useState } from "react";
import BrandedLoader from "../../components/BrandedLoader";
import StatusBadge from "../../components/admin/StatusBadge";
import EmptyState from "../../components/admin/EmptyState";
import { useToast } from "../../components/admin/Toast";
import { RotateCcw } from "lucide-react";
import { adminApi } from "../../lib/adminApi";

interface ReturnRequest {
  id: string;
  return_number: string | null;
  type: "return" | "exchange";
  reason: string;
  details: string | null;
  status: string;
  admin_notes: string | null;
  requested_at: string;
  order_items: {
    title_snapshot: string;
    price_snapshot: number;
    quantity: number;
    order_id: string;
    orders: { order_number: string | null } | null;
  } | null;
  profiles: { full_name: string } | null;
}

const STATUS_OPTIONS = ["requested", "approved", "rejected", "picked_up", "completed"];

export default function AdminReturns() {
  const toast = useToast();
  const [requests, setRequests] = useState<ReturnRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const load = () => {
    adminApi
      .get<ReturnRequest[]>("/returns/admin/all", { params: filter ? { status: filter } : {} })
      .then((res) => {
        setRequests(res.data);
        setLoading(false);
      });
  };

  useEffect(load, [filter]);

  const updateStatus = async (returnId: string, status: string) => {
    setSaving(returnId);
    try {
      await adminApi.put(`/returns/admin/${returnId}/status`, {
        status,
        admin_notes: notesDraft[returnId] ?? null,
      });
      toast.success(`Return marked as ${status.replace("_", " ")}.`);
      load();
    } catch {
      toast.error("Couldn't update that return — try again.");
    } finally {
      setSaving(null);
    }
  };

  if (loading) return <BrandedLoader label="Loading return requests..." />;

  return (
    <div className="mx-auto max-w-[1800px]">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold text-ink">
          Returns & Exchanges ({requests.length})
        </h1>
        <div className="flex items-center gap-2">
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="rounded-md border border-border px-2 py-1.5 font-body text-xs capitalize"
          >
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>{s.replace("_", " ")}</option>
            ))}
          </select>
          <button onClick={load} className="font-body text-sm font-semibold text-pink">
            Refresh
          </button>
        </div>
      </div>

      {requests.length === 0 && (
        <EmptyState
          icon={RotateCcw}
          title={`No return requests${filter ? ` with status "${filter.replace("_", " ")}"` : ""}.`}
          description={filter ? "Try a different status filter." : "Return and exchange requests will show up here."}
        />
      )}

      <div className="space-y-3">
        {requests.map((r) => (
          <div key={r.id} className="rounded-card border border-border bg-white">
            <button
              onClick={() => setExpandedId(expandedId === r.id ? null : r.id)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
            >
              <div className="min-w-0">
                <p className="font-body text-sm font-semibold capitalize text-ink">
                  {r.type} — {r.order_items?.title_snapshot || "Item"}
                </p>
                <p className="font-body text-xs text-muted">
                  {r.return_number && <span className="font-semibold text-teal">{r.return_number}</span>}
                  {r.return_number && " · "}
                  {r.profiles?.full_name || "Unknown customer"} · {new Date(r.requested_at).toLocaleString()}
                </p>
              </div>
              <span className="shrink-0">
                <StatusBadge status={r.status} />
              </span>
            </button>

            {expandedId === r.id && (
              <div className="border-t border-border px-4 py-3">
                <p className="font-body text-sm text-ink">
                  <span className="font-semibold">Reason:</span> {r.reason}
                </p>
                {r.details && (
                  <p className="mt-1 font-body text-sm text-ink">
                    <span className="font-semibold">Details:</span> {r.details}
                  </p>
                )}
                {r.order_items && (
                  <p className="mt-1 font-body text-xs text-muted">
                    Qty {r.order_items.quantity} · ₹{r.order_items.price_snapshot} · Order #
                    {r.order_items.orders?.order_number || r.order_items.order_id}
                  </p>
                )}

                <div className="mt-3 space-y-2 border-t border-border pt-3">
                  <label className="font-body text-xs font-semibold text-muted">Admin notes</label>
                  <textarea
                    value={notesDraft[r.id] ?? r.admin_notes ?? ""}
                    onChange={(e) => setNotesDraft((d) => ({ ...d, [r.id]: e.target.value }))}
                    rows={2}
                    placeholder="Internal notes (visible to admins only)"
                    className="w-full rounded-md border border-border px-2 py-1.5 font-body text-xs"
                  />
                  <div className="flex items-center gap-2">
                    <label className="font-body text-xs font-semibold text-muted">Update status:</label>
                    <select
                      value={r.status}
                      onChange={(e) => updateStatus(r.id, e.target.value)}
                      disabled={saving === r.id}
                      className="rounded-md border border-border px-2 py-1 font-body text-xs capitalize"
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s} value={s}>{s.replace("_", " ")}</option>
                      ))}
                    </select>
                  </div>
                  <p className="font-body text-[11px] text-muted">
                    Approving nudges the order's refund status to "requested" — the actual refund still goes
                    through the existing order refund workflow in Orders.
                  </p>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
