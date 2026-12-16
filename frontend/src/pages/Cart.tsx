import { packDeliveryLabel } from "../lib/packs";
import { Link, useNavigate } from "react-router-dom";
import { useState } from "react";
import { useCart } from "../hooks/useCart";
import { useCoupon } from "../hooks/useCoupon";
import { shippingFor, subtotalOf } from "../lib/pricing";
import { Minus, Plus, Trash2, ShoppingBag, Loader2, AlertCircle, X } from "lucide-react";

export default function Cart() {
  const { items, itemCount, loading, loadError, refresh, updateQuantity, removeItem } = useCart();
  const navigate = useNavigate();
  const [couponInput, setCouponInput] = useState("");
  // Line currently being changed. While a change is in flight its buttons
  // are disabled: quantity is sent as an absolute number computed from what
  // is on screen, so two quick taps used to send the same number twice and
  // silently lose an increment.
  const [busyId, setBusyId] = useState<string | null>(null);

  const subtotal = subtotalOf(items);
  const coupon = useCoupon(subtotal);
  const shippingFee = shippingFor(items);
  // Shown for information only; the subtotal above is already at sale prices.
  const mrpSavings = items.reduce((sum, i) => sum + Math.max(0, (i.products.mrp || 0) - i.products.sale_price) * i.quantity, 0);
  const total = Math.max(0, subtotal - coupon.discount + shippingFee);

  const change = async (itemId: string, run: () => Promise<void>) => {
    setBusyId(itemId);
    try {
      await run();
    } catch {
      // useCart already told the shopper what went wrong (toast); nothing
      // more to add here, but don't leave an unhandled rejection behind.
    } finally {
      setBusyId(null);
    }
  };

  const applyCoupon = () => {
    coupon.apply(couponInput);
    setCouponInput("");
  };

  // Not known yet — say so, instead of claiming the cart is empty.
  if (loading && items.length === 0) {
    return (
      <div className="flex h-[50vh] flex-col items-center justify-center gap-3" role="status">
        <Loader2 size={28} className="animate-spin text-pink" />
        <p className="font-body text-sm text-muted">Loading your cart…</p>
      </div>
    );
  }

  // A failed load is not an empty bag.
  if (loadError && items.length === 0) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center" role="alert">
        <AlertCircle size={40} className="mx-auto mb-3 text-pink" strokeWidth={1.5} />
        <h1 className="mb-2 font-display text-xl font-bold text-ink">Couldn't load your cart</h1>
        <p className="mb-6 font-body text-sm text-muted">{loadError}</p>
        <button
          onClick={() => refresh()}
          className="inline-block rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white"
        >
          Try again
        </button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center">
        <ShoppingBag size={40} className="mx-auto mb-3 text-gray-300" strokeWidth={1.5} />
        <h1 className="mb-2 font-display text-xl font-bold text-ink">Your cart is empty</h1>
        <p className="mb-6 font-body text-sm text-muted">Add items you love and they'll show up here.</p>
        <Link to="/" className="inline-block rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white">
          Start Shopping
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1800px] px-4 py-5 md:py-8">
      <h1 className="mb-4 font-display text-xl font-bold text-brand-ink md:text-2xl">
        Your cart{" "}
        <span className="font-body text-sm font-normal text-muted">
          ({itemCount} {itemCount === 1 ? "item" : "items"})
        </span>
      </h1>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_340px] md:items-start">
        <div className="space-y-3">
          {loadError && (
            <p role="alert" className="rounded-lg bg-red-50 p-3 font-body text-xs text-red-700">
              {loadError}
            </p>
          )}

          {items.map((item) => {
            const busy = busyId === item.id;
            const title = item.products.title;
            return (
              <div key={item.id} className="flex gap-3 rounded-xl border border-brand-line bg-white p-3">
                <Link to={item.combo_id ? `/combo/${item.combo_id}` : `/product/${item.products.slug}`} className="shrink-0" tabIndex={-1} aria-hidden="true">
                  <img
                    src={item.products.product_images?.[0]?.url || "https://placehold.co/120x120/F4F5F7/0C831F?text=Item"}
                    alt=""
                    className="h-20 w-20 rounded-lg bg-brand-page object-cover"
                  />
                </Link>
                <div className="flex min-w-0 flex-1 flex-col">
                  <Link to={item.combo_id ? `/combo/${item.combo_id}` : `/product/${item.products.slug}`} className="line-clamp-2 font-body text-sm font-semibold leading-snug text-brand-ink hover:underline">
                    {title}
                  </Link>
                  <p className="mt-0.5 font-body text-[11px] font-medium text-muted">
                    {item.products.pack_size || item.products.unit_label || "pack"}
                  </p>
                  {item.combo_id && (
                    <p className="mt-0.5 font-body text-[11px] font-semibold text-green-700">{packDeliveryLabel()}</p>
                  )}
                  <p className="mt-1 font-body text-sm font-bold text-brand-ink">₹{item.products.sale_price}</p>

                  <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => change(item.id, () => removeItem(item.id))}
                      disabled={busy}
                      aria-label={`Remove ${title} from cart`}
                      className="flex min-h-9 items-center gap-1 px-1 font-body text-xs font-semibold text-muted hover:text-brand-ink disabled:opacity-40"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      Remove
                    </button>

                    <div className="flex h-9 items-center overflow-hidden rounded-lg bg-brand-green text-white">
                      <button
                        type="button"
                        onClick={() => change(item.id, () => updateQuantity(item.id, Math.max(1, item.quantity - 1)))}
                        disabled={busy || item.quantity <= 1}
                        aria-label={`Decrease quantity of ${title}`}
                        className="flex h-9 w-10 items-center justify-center hover:bg-brand-yellow hover:text-brand-ink disabled:opacity-40"
                      >
                        <Minus size={14} aria-hidden="true" />
                      </button>
                      <span
                        className="w-8 text-center font-body text-sm font-bold"
                        aria-live="polite"
                        aria-label={`Quantity ${item.quantity}`}
                      >
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => change(item.id, () => updateQuantity(item.id, item.quantity + 1))}
                        disabled={busy}
                        aria-label={`Increase quantity of ${title}`}
                        className="flex h-9 w-10 items-center justify-center hover:bg-brand-yellow hover:text-brand-ink disabled:opacity-40"
                      >
                        <Plus size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          <div className="rounded-xl border border-brand-line bg-white p-4">
            {coupon.code && coupon.discount > 0 ? (
              <div className="flex items-center justify-between gap-2">
                <p className="font-body text-sm text-brand-ink">
                  <span className="font-bold">{coupon.code}</span> applied
                </p>
                <button
                  type="button"
                  onClick={coupon.remove}
                  aria-label={`Remove coupon ${coupon.code}`}
                  className="flex items-center gap-1 font-body text-xs font-semibold text-muted hover:text-brand-ink"
                >
                  <X size={14} aria-hidden="true" />
                  Remove
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <label htmlFor="coupon-code" className="sr-only">
                  Coupon code
                </label>
                <input
                  id="coupon-code"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") applyCoupon();
                  }}
                  placeholder="Coupon code"
                  autoCapitalize="characters"
                  className="min-w-0 flex-1 rounded-lg border border-brand-line px-3 py-2 font-body text-base outline-none focus:border-brand-ink md:text-sm"
                />
                <button
                  type="button"
                  onClick={applyCoupon}
                  disabled={!couponInput.trim()}
                  className="rounded-lg border border-brand-green px-4 py-2 font-body text-sm font-bold text-brand-green hover:bg-brand-yellow hover:text-brand-ink disabled:opacity-40"
                >
                  Apply
                </button>
              </div>
            )}
            <p aria-live="polite" className="mt-2 min-h-[1rem] font-body text-xs text-muted">
              {coupon.message}
            </p>
          </div>
        </div>

        {/* Summary: sticky just above the mobile bottom nav, and beside the items on desktop. */}
        <aside className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom)+8px)] z-10 space-y-3 rounded-xl border border-brand-line bg-white p-4 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] md:top-24 md:bottom-auto md:shadow-none">
          <div className="space-y-1.5 font-body text-sm">
            <div className="flex justify-between text-muted">
              <span>Subtotal</span>
              <span>₹{subtotal}</span>
            </div>
            {mrpSavings > 0 && (
              <div className="flex justify-between text-brand-green">
                <span>You save on MRP</span>
                <span>₹{mrpSavings}</span>
              </div>
            )}
            {coupon.discount > 0 && (
              <div className="flex justify-between text-brand-green">
                <span>Discount</span>
                <span>−₹{coupon.discount}</span>
              </div>
            )}
            <div className="flex justify-between text-muted">
              <span>Shipping</span>
              {shippingFee > 0 ? (
                <span className="font-semibold text-brand-ink">₹{shippingFee}</span>
              ) : (
                <span className="font-semibold text-brand-green">Free</span>
              )}
            </div>
            <div className="flex justify-between border-t border-brand-line pt-2 text-base font-bold text-brand-ink">
              <span>Total</span>
              <span>₹{total}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate("/checkout")}
            className="btn-gradient w-full px-6 py-3 font-body text-sm font-bold"
          >
            Proceed to Checkout
          </button>
        </aside>
      </div>
    </div>
  );
}
