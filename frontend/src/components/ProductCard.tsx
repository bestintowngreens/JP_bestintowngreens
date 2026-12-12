import { useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { Product } from "../lib/types";
import CountdownBadge from "./CountdownBadge";
import StarRating from "./StarRating";
import { useWishlist } from "../hooks/useWishlist";
import { usePendingAction } from "../context/PendingActionContext";
import { useCart } from "../hooks/useCart";

interface ProductCardProps {
  product: Product;
  compact?: boolean;
}

/**
 * Storefront product tile. Presentation only: cart reads/writes go through the
 * same useCart actions as before. Quantity is an integer pack count, capped at
 * stock_remaining; setting it to 0 removes the line.
 */
export default function ProductCard({ product, compact = true }: ProductCardProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { setPendingAction } = usePendingAction();
  const { items, addItem, updateQuantity, removeItem } = useCart();
  const { productIds, toggle } = useWishlist();
  const isWishlisted = productIds.has(product.id);
  const [busy, setBusy] = useState(false);

  const primaryImage =
    product.product_images?.find((i) => i.is_primary)?.url ||
    product.product_images?.[0]?.url ||
    "https://placehold.co/400x400/F4F5F7/0C831F?text=Fresh+Pick";

  const discountPct = Math.round(
    ((product.mrp - product.sale_price) / product.mrp) * 100
  );

  const outOfStock = product.stock_remaining <= 0;
  const lowStock =
    !outOfStock && product.stock_total > 0 && product.stock_remaining / product.stock_total < 0.15;

  // Countdown visibility is only driven by the product's own real flash-deal fields.
  const showCountdown = product.is_flash_deal;
  const countdownEndsAt = product.flash_deal_ends_at;

  const cardWidth = compact ? "w-[152px] sm:w-[176px]" : "w-full";
  const packLabel = product.pack_size || product.unit_label || "1 pack";
  const cartLine = items.find((i) => i.product_id === product.id);
  const inCart = cartLine?.quantity ?? 0;
  const maxQty = Math.max(0, product.stock_remaining);
  const label = product.title;

  const redirectIfAuthIssue = (err: any) => {
    if (err?.response?.status === 401 || err?.response?.status === 422) {
      navigate("/login", { state: { from: location.pathname } });
    }
  };

  const runCartAction = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (err: any) {
      redirectIfAuthIssue(err);
    } finally {
      setBusy(false);
    }
  };

  const handleAdd = () =>
    runCartAction(() => addItem(product.id, 1));

  const handleIncrement = () => {
    if (!cartLine) return handleAdd();
    if (inCart >= maxQty) return;
    return runCartAction(() => updateQuantity(cartLine.id, inCart + 1));
  };

  const handleDecrement = () => {
    if (!cartLine) return;
    if (inCart <= 1) return runCartAction(() => removeItem(cartLine.id));
    return runCartAction(() => updateQuantity(cartLine.id, inCart - 1));
  };

  const handleWishlistClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    try {
      await toggle(product.id);
    } catch (err: any) {
      if (err?.response?.status === 401 || err?.response?.status === 422) {
        // Remember what the person was trying to do AND where they were,
        // so Login.tsx can auto-add the wishlist item and return them here.
        setPendingAction({ type: "add_to_wishlist", productId: product.id });
        navigate("/login", { state: { from: location.pathname } });
      }
    }
  };

  return (
    <article
      className={`relative flex shrink-0 flex-col rounded-xl border border-brand-line bg-white p-2 ${cardWidth}`}
    >
      {/* Image */}
      <div className="relative">
        <Link
          to={`/product/${product.slug}`}
          tabIndex={-1}
          aria-hidden="true"
          className="block aspect-square overflow-hidden rounded-lg bg-brand-page"
        >
          <img
            src={primaryImage}
            alt=""
            loading="lazy"
            className={`h-full w-full object-cover ${outOfStock ? "opacity-60" : ""}`}
          />
        </Link>

        {discountPct > 0 && (
          <span className="absolute left-1.5 top-1.5 rounded-md bg-brand-green px-1.5 py-0.5 font-body text-[11px] font-bold text-white">
            {discountPct}% OFF
          </span>
        )}

        <button
          type="button"
          aria-label={isWishlisted ? `Remove ${label} from wishlist` : `Add ${label} to wishlist`}
          onClick={handleWishlistClick}
          className={`absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-sm transition-colors hover:text-brand-green ${
            isWishlisted ? "text-brand-green" : "text-brand-ink/50"
          }`}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill={isWishlisted ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M20.8 4.6c-1.8-1.8-4.7-1.8-6.5 0L12 6.9l-2.3-2.3c-1.8-1.8-4.7-1.8-6.5 0-1.8 1.8-1.8 4.7 0 6.5L12 20.4l8.8-9.3c1.8-1.8 1.8-4.7 0-6.5z" />
          </svg>
        </button>

        {showCountdown && (
          <div className="absolute bottom-1.5 left-1.5 right-1.5">
            <CountdownBadge endsAt={countdownEndsAt} />
          </div>
        )}

        {outOfStock && (
          <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-white/60">
            <span className="rounded-md bg-brand-ink px-2 py-1 font-body text-xs font-bold text-white">
              Out of stock
            </span>
          </div>
        )}
      </div>

      {/* Info */}
      <div className="flex flex-1 flex-col pt-2">
        <p className="font-body text-[11px] font-medium text-muted">{packLabel}</p>
        <Link
          to={`/product/${product.slug}`}
          className="mt-0.5 line-clamp-2 min-h-[2.6em] font-body text-[13px] font-semibold leading-snug text-brand-ink hover:underline sm:text-sm"
        >
          {product.title}
        </Link>
        {product.dispatch_hours > 0 && (
          <p className="mt-0.5 font-body text-[10px] font-semibold text-amber-700">
            Prepared to order · {product.dispatch_hours}h
          </p>
        )}

        <div className="mt-1.5 flex flex-wrap items-baseline gap-1.5">
          <span className="font-display text-sm font-bold text-brand-ink">₹{product.sale_price}</span>
          {product.mrp > product.sale_price && (
            <span className="font-body text-[11px] text-muted line-through">₹{product.mrp}</span>
          )}
        </div>

        {(lowStock || (product.rating > 0 && product.rating_count > 0)) && (
          <div className="mt-0.5 flex items-center gap-2">
            {product.rating > 0 && product.rating_count > 0 && (
              <span className="inline-flex items-center gap-1 font-body text-[10.5px] text-muted">
                <StarRating rating={product.rating} size={10} />
                {product.rating.toFixed(1)}
              </span>
            )}
            {lowStock && (
              <span className="font-body text-[10px] font-semibold text-brand-green">
                Only {product.stock_remaining} left
              </span>
            )}
          </div>
        )}

        {/* Add / stepper. Out-of-stock tiles get no control at all. */}
        {!outOfStock && (
          <div className="mt-2.5">
            {inCart === 0 ? (
              <button
                type="button"
                onClick={handleAdd}
                disabled={busy}
                aria-label={`Add ${label} to cart`}
                className="h-9 w-full rounded-lg border border-brand-green bg-white font-body text-sm font-extrabold text-brand-green transition-colors hover:bg-brand-yellow hover:text-brand-ink disabled:opacity-50"
              >
                ADD
              </button>
            ) : (
              <div className="flex h-9 w-full items-center justify-between overflow-hidden rounded-lg bg-brand-green text-white">
                <button
                  type="button"
                  onClick={handleDecrement}
                  disabled={busy}
                  aria-label={`Decrease quantity of ${label}`}
                  className="flex h-9 w-10 items-center justify-center text-lg font-bold hover:bg-brand-yellow hover:text-brand-ink disabled:opacity-50"
                >
                  −
                </button>
                <span className="font-body text-sm font-bold" aria-live="polite">
                  {inCart}
                </span>
                <button
                  type="button"
                  onClick={handleIncrement}
                  disabled={busy || inCart >= maxQty}
                  aria-label={`Increase quantity of ${label}`}
                  className="flex h-9 w-10 items-center justify-center text-lg font-bold hover:bg-brand-yellow hover:text-brand-ink disabled:opacity-50"
                >
                  +
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
