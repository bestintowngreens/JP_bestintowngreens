import { useEffect, useState } from "react";
import { LifeBuoy } from "lucide-react";
import { useToast } from "../../components/admin/Toast";
import { adminApi } from "../../lib/adminApi";
import { friendlyError } from "../../lib/errorMessage";

interface SupportRequest {
  id: string;
  user_id: string;
  order_id: string | null;
  kind: string;
  status: string;
  message: string;
  created_at: string;
}

const FILTERS = [
  { value: "", label: "All" },
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In progress" },
  { value: "resolved", label: "Resolved" },
];

const KIND_LABEL: Record<string, string> = {
  cancel: "Cancel order",
  refund: "Refund",
  delivery: "Delivery issue",
  other: "Other",
};

export default function AdminSupport() {
  const toast = useToast();
  const [items, setItems] = useState<SupportRequest[]>([]);
  const [filter, setFilter] = useState("open");
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.get<{ items: SupportRequest[] }>("/admin/support/requests", {
        params: filter ? { status: filter } : {},
      });
      setItems(data.items);
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't load support requests"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const setStatus = async (r: SupportRequest, status: string) => {
    try {
      await adminApi.patch(`/admin/support/requests/${r.id}`, { status });
      toast.success(`Marked ${status.replace("_", " ")}`);
      await load();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't update that request"));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <LifeBuoy size={20} className="text-brand-green" />
        <div>
          <h1 className="font-display text-xl font-bold text-ink">Support requests</h1>
          <p className="font-body text-sm text-gray-500">Cancellations, refunds and delivery issues from customers.</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.value || "all"}
            type="button"
            onClick={() => setFilter(f.value)}
            className={`rounded-full px-3 py-1.5 font-body text-xs font-semibold ${
              filter === f.value ? "bg-brand-green text-white" : "border border-border text-ink"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <section className="rounded-xl border border-border bg-white">
        {loading ? (
          <p className="p-4 font-body text-sm text-gray-500">Loading…</p>
        ) : items.length === 0 ? (
          <p className="p-4 font-body text-sm text-gray-500">No requests here.</p>
        ) : (
          <div className="divide-y divide-border">
            {items.map((r) => (
              <div key={r.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-panel px-2.5 py-0.5 font-body text-xs font-semibold text-ink">
                    {KIND_LABEL[r.kind] || r.kind}
                  </span>
                  <span className="font-body text-xs text-gray-500">
                    Ref {r.id.slice(0, 8).toUpperCase()} · {new Date(r.created_at).toLocaleString()}
                  </span>
                  {r.order_id && <span className="font-body text-xs text-gray-500">· Order linked</span>}
                </div>
                <p className="font-body text-sm text-ink">{r.message}</p>
                <div className="flex flex-wrap gap-2">
                  {["open", "in_progress", "resolved"].map((s) => (
                    <button
                      key={s}
                      type="button"
                      disabled={r.status === s}
                      onClick={() => setStatus(r, s)}
                      className="rounded-lg border border-border px-3 py-1 font-body text-xs font-semibold text-ink disabled:bg-brand-green disabled:text-white"
                    >
                      {s === "open" ? "Open" : s === "in_progress" ? "In progress" : "Resolved"}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
