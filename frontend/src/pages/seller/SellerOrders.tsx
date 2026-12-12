import { friendlyError } from "../../lib/errorMessage";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import SellerPagination from "../../components/seller/SellerPagination";
import { useToast } from "../../context/ToastContext";

const STATUS_COLORS: Record<string, string> = {
  pending: "bg-panel text-muted",
  packed: "bg-blue-100 text-blue-700",
  shipped: "bg-amber-100 text-amber-700",
  delivered: "bg-green-100 text-green-700",
};

const PAGE_SIZE = 20;

interface PaginatedOrders {
  items: any[];
  total: number;
  page: number;
  page_size: number;
}

export default function SellerOrders() {
  const { showToast } = useToast();
  const [orders, setOrders] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [updating, setUpdating] = useState<string | null>(null);

  // Paginated server-side now — this used to load every order item this
  // seller has ever fulfilled on every visit. See
  // backend/app/routers/seller.py.
  const load = () =>
    api.get<PaginatedOrders>("/seller/orders", { params: { page, page_size: PAGE_SIZE } }).then((res) => {
      setOrders(res.data.items);
      setTotal(res.data.total);
    });

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const updateStatus = async (itemId: string, status: string, tracking?: string, courier?: string) => {
    setUpdating(itemId);
    try {
      await api.put(`/seller/orders/${itemId}/fulfill`, { status, tracking_number: tracking, courier_name: courier });
    } catch (err: any) {
      // e.g. 409 when the order hasn't been paid (or was cancelled/refunded).
      showToast(friendlyError(err, "Couldn't update this order. Please try again."));
    }
    try {
      await load();
    } finally {
      setUpdating(null);
    }
  };

  return (
    <div>
      <h1 className="mb-6 font-display text-2xl font-bold text-ink">Orders ({total})</h1>

      {orders.length === 0 ? (
        <div className="rounded-card border border-border bg-white p-8 text-center">
          <p className="font-body text-muted">No orders yet.</p>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {orders.map((o) => (
              <div key={o.order_item_id} className="rounded-card border border-border bg-white p-4">
                <div className="flex items-center gap-3">
                  <img src={o.product_image || "https://placehold.co/60x80"} alt="" className="h-14 w-10 rounded object-cover" />
                  <div className="flex-1">
                    <p className="font-body text-sm font-semibold text-ink">{o.product_title}</p>
                    <p className="font-body text-xs text-muted">
                      Order #{o.order_number} · Qty: {o.quantity} · ₹{o.price} · {o.customer_name}
                    </p>
                  </div>
                  <span className={`rounded-full px-2.5 py-0.5 font-body text-[10px] font-bold ${STATUS_COLORS[o.status] || "bg-panel"}`}>
                    {o.status}
                  </span>
                </div>

                {o.status !== "delivered" && (
                  <div className="mt-3 flex gap-2">
                    {o.status === "pending" && (
                      <button
                        onClick={() => updateStatus(o.order_item_id, "packed")}
                        disabled={updating === o.order_item_id}
                        className="rounded-full bg-pink px-3 py-1.5 font-body text-xs font-bold text-white disabled:opacity-50"
                      >
                        Mark Ready for Pickup
                      </button>
                    )}
                    {o.status === "packed" && (
                      <p className="rounded-lg bg-green-50 px-3 py-2 font-body text-xs font-semibold text-green-800">
                        Ready for pickup. JP's Best in Town will arrange delivery.
                      </p>
                    )}
                    {o.status === "shipped" && (
                      // Sellers can't mark an item delivered (F-2): it flips to
                      // "delivered" when the customer confirms receipt or the
                      // courier reports delivery, and that is what releases the payout.
                      <p className="font-body text-xs text-muted">
                        Our delivery team has the order. Awaiting customer delivery confirmation.
                      </p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
          <SellerPagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
        </>
      )}
    </div>
  );
}
