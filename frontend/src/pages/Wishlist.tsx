import { Link } from "react-router-dom";
import { useWishlist } from "../hooks/useWishlist";
import { useCart } from "../hooks/useCart";
import { useRequireAuth } from "../hooks/useRequireAuth";
import { useAuth } from "../context/AuthContext";
import { Heart, ShoppingBag, Trash2, Loader2, ArrowRight } from "lucide-react";

export default function Wishlist() {
  const { items, loading, remove } = useWishlist();
  const { addItem } = useCart();
  const { isLoggedIn } = useAuth();
  const { requireAuth } = useRequireAuth();

  // Each pack size is its own product, so a wishlist item goes straight
  // into the bag as one pack.
  const handleMoveToBag = (productId: string) => {
    requireAuth(
      async () => {
        await addItem(productId, 1);
        await remove(productId);
      },
      { type: "add_to_cart", productId, quantity: 1 }
    );
  };

  if (!isLoggedIn) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <Heart size={40} className="mx-auto mb-3 text-gray-300" />
        <h1 className="mb-2 font-display text-xl font-bold text-ink">Your wishlist</h1>
        <p className="mb-6 font-body text-sm text-muted">Sign in to save your favourite items.</p>
        <Link
          to="/login"
          className="inline-block rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white"
        >
          Sign In
        </Link>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex h-[60vh] items-center justify-center">
        <Loader2 size={28} className="animate-spin text-pink" />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <Heart size={40} className="mx-auto mb-3 text-gray-300" />
        <h1 className="mb-2 font-display text-xl font-bold text-ink">Your wishlist is empty</h1>
        <p className="mb-6 font-body text-sm text-muted">Save items you love and they'll appear here.</p>
        <Link
          to="/shop"
          className="inline-flex items-center gap-1 rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white"
        >
          Start Shopping
          <ArrowRight size={14} />
        </Link>
      </div>
    );
  }

  return (
    <div className="px-4 py-6">
      <h1 className="mb-6 font-display text-xl font-bold text-ink md:text-2xl">
        My Wishlist <span className="font-body text-sm font-normal text-muted">({items.length})</span>
      </h1>

      <div className="space-y-3">
        {items.map((item) => {
          const product = item.products;
          const discount = product.mrp > product.sale_price
            ? Math.round(((product.mrp - product.sale_price) / product.mrp) * 100)
            : 0;

          return (
            <div
              key={item.id}
              className="flex gap-3 rounded-xl border border-gray-100 bg-white p-3 transition-shadow hover:shadow-sm"
            >
              <Link to={`/product/${product.slug}`} className="shrink-0">
                <img
                  src={product.product_images?.[0]?.url || "https://placehold.co/80x100"}
                  alt={product.title}
                  className="h-24 w-20 rounded-lg object-cover md:h-28"
                />
              </Link>

              <div className="flex min-w-0 flex-1 flex-col justify-between">
                <div>
                  <Link to={`/product/${product.slug}`}>
                    <h3 className="truncate font-body text-sm font-semibold text-ink hover:text-pink">
                      {product.title}
                    </h3>
                  </Link>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="font-body text-sm font-bold text-pink">₹{product.sale_price}</span>
                    {discount > 0 && (
                      <>
                        <span className="font-body text-xs text-gray-400 line-through">₹{product.mrp}</span>
                        <span className="font-body text-[10px] font-semibold text-green-600">{discount}% off</span>
                      </>
                    )}
                  </div>
                  {product.stock_remaining <= 0 && (
                    <p className="mt-1 font-body text-[10px] font-semibold text-pink">Out of stock</p>
                  )}
                </div>

                <div className="mt-2 flex gap-2">
                  <button
                    onClick={() => handleMoveToBag(product.id)}
                    disabled={product.stock_remaining <= 0}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-pink py-2 font-body text-[11px] font-bold text-white transition-colors hover:bg-pink/90 disabled:opacity-40 md:text-xs"
                  >
                    <ShoppingBag size={12} />
                    {product.stock_remaining > 0 ? "Move to Cart" : "Unavailable"}
                  </button>
                  <button
                    onClick={() => remove(product.id)}
                    className="rounded-full p-2 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-500"
                    aria-label="Remove from wishlist"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}