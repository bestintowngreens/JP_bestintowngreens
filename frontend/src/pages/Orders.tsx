import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Package, Truck, RotateCcw, ChevronDown, Loader2 } from "lucide-react";
import { api } from "../lib/api";
import ConfirmModal from "../components/ConfirmModal";
import OrderStatusStepper from "../components/OrderStatusStepper";
import ReturnRequestModal from "../components/ReturnRequestModal";

interface OrderItem {
  id: string;
  title_snapshot: string;
  price_snapshot: number;
  quantity: number;
  seller_fulfillment_status?: string;
  products: { product_images: { url: string; is_primary?: boolean }[] } | null;
}

interface OrderAddress {
  full_name: string;
  phone: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  pincode: string;
}

interface Order {
  id: string;
  order_number: string | null;
  status: string;
  total: number;
  payment_status: string;
  created_at: string;
  tracking_number: string | null;
  carrier: string | null;
  delivery_mode?: string;
  delivery_date?: string | null;
  delivery_slot?: string | null;
  is_preorder?: boolean;
  refund_status: string;
  order_items: OrderItem[];
  addresses: OrderAddress | null;
}

const CANCELLABLE = new Set(["pending", "paid", "processing"]);

interface ReturnRequest {
  id: string;
  order_item_id: string;
  type: "return" | "exchange";
  status: string;
}

const RETURN_STATUS_BADGE: Record<string, string> = {
  requested: "bg-panel text-muted",
  approved: "bg-teal/10 text-teal",
  rejected: "bg-red-50 text-red-700",
  picked_up: "bg-navy/10 text-navy",
  completed: "bg-teal/10 text-teal",
};

const STATUS_BADGE: Record<string, string> = {
  pending: "bg-panel text-muted",
  paid: "bg-teal/10 text-teal",
  processing: "bg-teal/10 text-teal",
  shipped: "bg-navy/10 text-navy",
  delivered: "bg-teal/10 text-teal",
  cancelled: "bg-panel text-muted",
  refunded: "bg-panel text-muted",
};

export default function Orders() {
  const location = useLocation() as { state?: { justPlaced?: boolean } };
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [returnRequests, setReturnRequests] = useState<Record<string, ReturnRequest>>({});
  const [returnModalItem, setReturnModalItem] = useState<{ id: string; title: string } | null>(null);
  const [confirmingItemId, setConfirmingItemId] = useState<string | null>(null);

  const load = () => {
    api.get<Order[]>("/orders").then((res) => setOrders(res.data));
    api.get<ReturnRequest[]>("/returns/my").then((res) => {
      const byItem: Record<string, ReturnRequest> = {};
      for (const r of res.data) byItem[r.order_item_id] = r;
      setReturnRequests(byItem);
    });
  };

  useEffect(load, []);

  const handleCancel = async (orderId: string) => {
    setCancelTarget(null);
    setCancellingId(orderId);
    setError(null);
    try {
      await api.post(`/orders/${orderId}/cancel`);
      load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Couldn't cancel this order.");
    } finally {
      setCancellingId(null);
    }
  };

  // F-2: an item only becomes "delivered" when the customer confirms receipt
  // (or the courier reports it) — sellers can't mark their own items delivered.
  const handleConfirmDelivery = async (itemId: string) => {
    setConfirmingItemId(itemId);
    setError(null);
    try {
      await api.post(`/orders/items/${itemId}/confirm-delivery`);
      load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Couldn't confirm delivery. Please try again.");
    } finally {
      setConfirmingItemId(null);
    }
  };

  if (orders === null) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <Loader2 size={24} className="animate-spin text-pink" />
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <Package size={40} className="mx-auto mb-3 text-gray-300" />
        <h1 className="mb-2 font-display text-xl font-bold text-ink">No orders yet</h1>
        <p className="mb-6 font-body text-sm text-muted">
          Everything you order will show up here, with live tracking.
        </p>
        <Link
          to="/"
          className="inline-block rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white"
        >
          Start Shopping
        </Link>
      </div>
    );
  }

  return (
    <div className="px-4 py-6">
      {location.state?.justPlaced && (
        <div className="mb-4 rounded-md bg-teal/10 p-4 font-body text-sm font-semibold text-teal">
          Order placed! We'll email you the tracking details shortly.
        </div>
      )}
      {error && (
        <div className="mb-4 rounded-md bg-red-50 p-3 font-body text-sm text-red-700">{error}</div>
      )}

      <h1 className="mb-5 font-display text-2xl font-bold text-ink">Your Orders</h1>

      <div className="space-y-4">
        {orders.map((o) => {
          const expanded = expandedId === o.id;
          const primaryItem = o.order_items[0];
          const primaryImage =
            primaryItem?.products?.product_images?.find((i) => i.is_primary)?.url ||
            primaryItem?.products?.product_images?.[0]?.url;
          const extraCount = o.order_items.length - 1;

          return (
            <div key={o.id} className="border border-border bg-white">
              {/* Header row */}
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <div>
                  <p className="font-body text-[11px] text-muted">
                    {o.order_number && <span className="font-bold text-ink">Order #{o.order_number}</span>}
                    {o.order_number && " · "}
                    Placed {new Date(o.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  </p>
                  <p className="font-display text-sm font-bold text-ink">₹{o.total.toFixed(0)}</p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 font-body text-[10px] font-bold capitalize ${STATUS_BADGE[o.status] || "bg-panel text-muted"}`}
                >
                  {o.status}
                </span>
              </div>

              {/* Status stepper */}
              <div className="border-b border-border px-4 py-4">
                <OrderStatusStepper status={o.status} />
              </div>

              {(o.delivery_date || o.delivery_slot) && (
                <div className="mx-4 my-3 rounded-xl bg-green-50 px-3 py-2 text-xs text-green-900">
                  <strong>Delivery:</strong> {o.delivery_date ? new Date(`${o.delivery_date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "To be scheduled"}
                  {o.delivery_mode === "express" ? " · Express request (within 4 hours)" : o.delivery_slot ? ` · ${o.delivery_slot.replace("-", " – ")}` : ""}
                  {o.is_preorder ? " · Preorder" : ""}
                </div>
              )}

              {/* Item preview (collapsed) */}
              <button
                onClick={() => setExpandedId(expanded ? null : o.id)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left"
              >
                <img
                  src={primaryImage || "https://placehold.co/60x80/F7F6F3/15171C?text=Fresh+Food"}
                  alt=""
                  className="h-16 w-12 shrink-0 border border-border object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-body text-sm font-semibold text-ink">
                    {primaryItem?.title_snapshot}
                  </p>
                  {extraCount > 0 && (
                    <p className="font-body text-xs text-muted">+{extraCount} more item{extraCount > 1 ? "s" : ""}</p>
                  )}
                </div>
                <ChevronDown
                  size={16}
                  className={`shrink-0 text-muted transition-transform ${expanded ? "rotate-180" : ""}`}
                />
              </button>

              {/* Expanded details */}
              {expanded && (
                <div className="border-t border-border px-4 py-4">
                  <div className="space-y-3">
                    {o.order_items.map((item) => {
                      const img =
                        item.products?.product_images?.find((i) => i.is_primary)?.url ||
                        item.products?.product_images?.[0]?.url;
                      return (
                        <div key={item.id} className="flex gap-3">
                          <img
                            src={img || "https://placehold.co/60x80/F7F6F3/15171C?text=Fresh+Food"}
                            alt=""
                            className="h-16 w-12 shrink-0 border border-border object-cover"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-body text-sm font-semibold text-ink">
                              {item.title_snapshot}
                            </p>
                            <p className="font-body text-xs text-muted">
                              Qty {item.quantity}
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            <p className="font-body text-sm font-semibold text-ink">
                              ₹{(item.price_snapshot * item.quantity).toFixed(0)}
                            </p>
                            {item.seller_fulfillment_status === "shipped" && o.payment_status === "paid" && (
                              <button
                                onClick={() => handleConfirmDelivery(item.id)}
                                disabled={confirmingItemId === item.id}
                                className="rounded-full bg-teal px-3 py-1 font-body text-[11px] font-bold text-white disabled:opacity-50"
                              >
                                {confirmingItemId === item.id ? "Confirming..." : "Confirm received"}
                              </button>
                            )}
                            {o.status === "delivered" && (
                              returnRequests[item.id] ? (
                                <span
                                  className={`rounded-full px-2 py-0.5 font-body text-[10px] font-bold capitalize ${
                                    RETURN_STATUS_BADGE[returnRequests[item.id].status] || "bg-panel text-muted"
                                  }`}
                                >
                                  {returnRequests[item.id].type}: {returnRequests[item.id].status.replace("_", " ")}
                                </span>
                              ) : (
                                <button
                                  onClick={() => setReturnModalItem({ id: item.id, title: item.title_snapshot })}
                                  className="font-body text-[11px] font-semibold text-pink underline"
                                >
                                  Return / Exchange
                                </button>
                              )
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {o.addresses && (
                    <div className="mt-4 border-t border-border pt-3">
                      <p className="mb-1 font-body text-[11px] font-bold uppercase tracking-wide text-muted">
                        Delivery Address
                      </p>
                      <p className="font-body text-xs text-ink">
                        {o.addresses.full_name} · {o.addresses.phone}
                      </p>
                      <p className="font-body text-xs text-muted">
                        {o.addresses.line1}
                        {o.addresses.line2 ? `, ${o.addresses.line2}` : ""}, {o.addresses.city},{" "}
                        {o.addresses.state} — {o.addresses.pincode}
                      </p>
                    </div>
                  )}

                  {o.tracking_number && (
                    <div className="mt-4 flex items-center gap-2 border-t border-border pt-3">
                      <Truck size={14} className="text-navy" />
                      <p className="font-body text-xs text-ink">
                        Tracking: <span className="font-semibold">{o.tracking_number}</span>
                        {o.carrier && <span className="text-muted"> ({o.carrier})</span>}
                      </p>
                    </div>
                  )}

                  {o.refund_status !== "none" && (
                    <div className="mt-4 flex items-center gap-2 border-t border-border pt-3">
                      <RotateCcw size={14} className="text-pink" />
                      <p className="font-body text-xs font-semibold capitalize text-pink">
                        Refund {o.refund_status}
                      </p>
                    </div>
                  )}

                  {CANCELLABLE.has(o.status) && (
                    <button
                      onClick={() => setCancelTarget(o.id)}
                      disabled={cancellingId === o.id}
                      className="mt-4 border-t border-border pt-3 font-body text-xs font-semibold text-pink underline disabled:opacity-50"
                    >
                      {cancellingId === o.id ? "Cancelling..." : "Cancel order"}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <ConfirmModal
        isOpen={!!cancelTarget}
        title="Cancel Order"
        message="Are you sure you want to cancel this order? If it was already paid, a refund will be requested automatically."
        confirmLabel="Cancel Order"
        cancelLabel="Keep Order"
        danger
        onConfirm={() => cancelTarget && handleCancel(cancelTarget)}
        onCancel={() => setCancelTarget(null)}
      />

      <ReturnRequestModal
        isOpen={!!returnModalItem}
        orderItemId={returnModalItem?.id || ""}
        itemTitle={returnModalItem?.title || ""}
        onClose={() => setReturnModalItem(null)}
        onSubmitted={() => {
          setReturnModalItem(null);
          load();
        }}
      />
    </div>
  );
}
