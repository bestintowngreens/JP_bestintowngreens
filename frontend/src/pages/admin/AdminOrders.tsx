import { friendlyError } from "../../lib/errorMessage";
import { inr } from "../../lib/format";
import { useEffect, useState } from "react";
import BrandedLoader from "../../components/BrandedLoader";
import AdminPagination from "../../components/admin/AdminPagination";
import StatusBadge from "../../components/admin/StatusBadge";
import EmptyState from "../../components/admin/EmptyState";
import { useToast } from "../../components/admin/Toast";
import { ShoppingBag } from "lucide-react";
import { adminApi } from "../../lib/adminApi";

interface OrderItem {
  id: string;
  title_snapshot: string;
  quantity: number;
  price_snapshot: number;
  seller_fulfillment_status?: string | null;
  products?: { seller_id?: string | null } | null;
  pack_contents?: { title: string; label?: string; grams?: number | null; units?: number; unit_label?: string | null; is_free: boolean }[] | null;
}

interface Address {
  full_name: string;
  phone: string;
  city: string;
  state: string;
}

interface Order {
  id: string;
  order_number: string;
  status: string;
  total: number;
  payment_status: string;
  delivery_mode?: string;
  delivery_date?: string | null;
  delivery_slot?: string | null;
  is_preorder?: boolean;
  created_at: string;
  tracking_number: string | null;
  carrier: string | null;
  refund_status: string;
  refund_amount: number | null;
  order_items: OrderItem[];
  addresses: Address | null;
}

const STATUS_OPTIONS = ["pending", "paid", "processing", "shipped", "delivered", "cancelled", "refunded"];
const REFUND_OPTIONS = ["none", "requested", "processing", "refunded"];
const PAGE_SIZE = 20;

interface PaginatedOrders {
  items: Order[];
  total: number;
  page: number;
  page_size: number;
}

export default function AdminOrders() {
  const toast = useToast();
  const [orders, setOrders] = useState<Order[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // local edit buffers, keyed by order id, so typing doesn't trigger a save on every keystroke
  const [drafts, setDrafts] = useState<Record<string, { tracking_number: string; carrier: string; refund_status: string; refund_amount: string }>>({});
  const [saving, setSaving] = useState<string | null>(null);

  // Paginated server-side now — this used to load every order ever
  // placed on every visit (and every 20s refresh). See
  // backend/app/routers/admin.py.
  const load = () => {
    adminApi.get<PaginatedOrders>("/admin/orders", { params: { page, page_size: PAGE_SIZE } }).then((res) => {
      setOrders(res.data.items);
      setTotal(res.data.total);
      setLoading(false);
    });
  };

  useEffect(() => {
    load();
    // near-real-time without websockets — refresh every 20s while the tab is open
    const interval = setInterval(load, 20000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const updateStatus = async (orderId: string, status: string) => {
    try {
      await adminApi.patch(`/admin/orders/${orderId}`, { status });
      toast.success(`Order marked as ${status}.`);
      load();
    } catch {
      toast.error("Couldn't update order status — try again.");
    }
  };

  const markItemShipped = async (itemId: string) => {
    try {
      await adminApi.post(`/admin/order-items/${itemId}/mark-shipped`);
      toast.success("Handed over to delivery.");
      load();
    } catch (err: any) {
      toast.error(friendlyError(err, "Couldn't update delivery status."));
    }
  };

  const startEditing = (order: Order) => {
    setDrafts((d) => ({
      ...d,
      [order.id]: {
        tracking_number: order.tracking_number || "",
        carrier: order.carrier || "",
        refund_status: order.refund_status || "none",
        refund_amount: order.refund_amount != null ? String(order.refund_amount) : "",
      },
    }));
  };

  const saveDraft = async (orderId: string) => {
    const draft = drafts[orderId];
    if (!draft) return;
    setSaving(orderId);
    try {
      await adminApi.patch(`/admin/orders/${orderId}`, {
        tracking_number: draft.tracking_number || null,
        carrier: draft.carrier || null,
        refund_status: draft.refund_status,
        refund_amount: draft.refund_amount ? parseFloat(draft.refund_amount) : null,
      });
      toast.success("Order updated.");
      load();
    } catch {
      toast.error("Couldn't save those changes — try again.");
    } finally {
      setSaving(null);
    }
  };

  if (loading) return <BrandedLoader label="Loading orders..." />;

  return (
    <div className="mx-auto max-w-[1800px]">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold text-ink">Orders ({total})</h1>
        <button onClick={load} className="font-body text-sm font-semibold text-pink">
          Refresh
        </button>
      </div>

      {orders.length === 0 && (
        <EmptyState
          icon={ShoppingBag}
          title="No orders yet."
          description="Orders will show up here as soon as customers start checking out."
        />
      )}

      <div className="space-y-3">
        {orders.map((order) => (
          <div key={order.id} className="rounded-card border border-border bg-white">
            <button
              onClick={() => {
                const opening = expandedId !== order.id;
                setExpandedId(opening ? order.id : null);
                if (opening && !drafts[order.id]) startEditing(order);
              }}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
            >
              <div className="min-w-0">
                <p className="font-body text-sm font-semibold text-ink">
                  Order #{order.order_number}
                </p>
                <p className="font-body text-xs text-muted">
                  {order.addresses?.full_name || "Unknown customer"} · {new Date(order.created_at).toLocaleString()} · {inr(order.total)}
                </p>
              </div>
              <span className="shrink-0">
                <StatusBadge status={order.status} />
              </span>
            </button>

            {expandedId === order.id && (
              <div className="border-t border-border px-4 py-3">
                <div className="mb-3 space-y-1">
                  {order.order_items.map((item) => {
                    const itemStatus = item.seller_fulfillment_status || "pending";
                    const canHandOff = itemStatus === "packed" || (itemStatus === "pending" && !item.products?.seller_id);
                    return (
                      <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 last:border-0">
                        <div>
                          <p className="font-body text-sm font-semibold text-ink">
                            {item.title_snapshot} × {item.quantity} — {inr(item.price_snapshot)}
                          </p>
                          {item.pack_contents && item.pack_contents.length > 0 && (
                            <p className="text-[11px] text-muted">
                              Includes: {item.pack_contents.map((c) => `${c.title} ${c.is_free ? "(free)" : c.label ?? `${c.grams} g`}`).join(", ")}
                            </p>
                          )}
                          <p className="text-[11px] capitalize text-muted">Fulfilment: {itemStatus === "packed" ? "Ready for pickup" : itemStatus}</p>
                        </div>
                        {canHandOff && (
                          <button onClick={() => markItemShipped(item.id)}
                            className="rounded-full bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800">
                            Hand to delivery
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                {order.addresses && (
                  <p className="mb-3 font-body text-xs text-muted">
                    {order.addresses.phone} · {order.addresses.city}, {order.addresses.state}
                  </p>
                )}
                <div className="flex items-center gap-2">
                  <label className="font-body text-xs font-semibold text-muted">Update status:</label>
                  <select
                    value={order.status}
                    onChange={(e) => updateStatus(order.id, e.target.value)}
                    className="rounded-md border border-border px-2 py-1 font-body text-xs capitalize"
                  >
                    {STATUS_OPTIONS.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>

                {drafts[order.id] && (
                  <div className="mt-4 space-y-2 border-t border-border pt-3">
                    <p className="font-body text-xs font-bold text-ink">Shipping & Refund</p>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        value={drafts[order.id].tracking_number}
                        onChange={(e) =>
                          setDrafts((d) => ({ ...d, [order.id]: { ...d[order.id], tracking_number: e.target.value } }))
                        }
                        placeholder="Tracking number"
                        className="rounded-md border border-border px-2 py-1.5 font-body text-xs"
                      />
                      <input
                        value={drafts[order.id].carrier}
                        onChange={(e) =>
                          setDrafts((d) => ({ ...d, [order.id]: { ...d[order.id], carrier: e.target.value } }))
                        }
                        placeholder="Carrier (e.g. Delhivery)"
                        className="rounded-md border border-border px-2 py-1.5 font-body text-xs"
                      />
                      <select
                        value={drafts[order.id].refund_status}
                        onChange={(e) =>
                          setDrafts((d) => ({ ...d, [order.id]: { ...d[order.id], refund_status: e.target.value } }))
                        }
                        className="rounded-md border border-border px-2 py-1.5 font-body text-xs capitalize"
                      >
                        {REFUND_OPTIONS.map((r) => (
                          <option key={r} value={r}>Refund: {r}</option>
                        ))}
                      </select>
                      <input
                        type="number"
                        value={drafts[order.id].refund_amount}
                        onChange={(e) =>
                          setDrafts((d) => ({ ...d, [order.id]: { ...d[order.id], refund_amount: e.target.value } }))
                        }
                        placeholder="Refund amount (₹)"
                        className="rounded-md border border-border px-2 py-1.5 font-body text-xs"
                      />
                    </div>
                    <button
                      onClick={() => saveDraft(order.id)}
                      disabled={saving === order.id}
                      className="rounded-full bg-ink px-4 py-1.5 font-body text-xs font-bold text-white disabled:opacity-50"
                    >
                      {saving === order.id ? "Saving..." : "Save shipping & refund"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <AdminPagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
    </div>
  );
}
