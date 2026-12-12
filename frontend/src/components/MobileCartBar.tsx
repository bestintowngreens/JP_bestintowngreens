import { Link, useLocation } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { useCart } from "../hooks/useCart";

/**
 * Mobile-only summary bar shown above the bottom nav whenever the bag has items.
 * Hidden on the cart and checkout pages, where the bag is already the focus.
 */
export default function MobileCartBar() {
  const { items, itemCount } = useCart();
  const { pathname } = useLocation();

  if (itemCount === 0) return null;
  if (pathname.startsWith("/cart") || pathname.startsWith("/checkout")) return null;

  const total = items.reduce((sum, i) => sum + i.products.sale_price * i.quantity, 0);

  return (
    <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 md:hidden">
      <Link
        to="/cart"
        className="flex items-center justify-between bg-brand-green px-4 py-3 font-body text-white shadow-[0_-2px_10px_rgba(0,0,0,0.08)]"
      >
        <span className="text-sm font-semibold">
          {itemCount} {itemCount === 1 ? "item" : "items"} · ₹{total}
        </span>
        <span className="flex items-center gap-1 text-sm font-bold">
          View cart <ChevronRight size={16} aria-hidden="true" />
        </span>
      </Link>
    </div>
  );
}
