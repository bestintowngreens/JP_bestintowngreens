import { useEffect, useRef, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { api } from "../lib/api";
import { useCart } from "../hooks/useCart";
import { useRequireAuth } from "../hooks/useRequireAuth";
import { useWishlist } from "../hooks/useWishlist";
import {
  Heart,
  Share2,
  Truck,
  RotateCcw,
  ShieldCheck,
  Minus,
  Plus,
  Loader2,
  AlertCircle,
} from "lucide-react";
import LoginModal from "../components/LoginModal";
import ProductReviews from "../components/ProductReviews";
import ImageGallery from "../components/ImageGallery";
import StructuredData from "../components/StructuredData";
import StarRating from "../components/StarRating";
import SEO from "../components/SEO";
import { SITE_URL } from "../lib/siteUrl";
import { BuyNowItem } from "../lib/types";

interface ProductImage {
  url: string;
  is_primary: boolean;
  sort_order: number;
}

interface Product {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  mrp: number;
  sale_price: number;
  stock_total: number;
  stock_remaining: number;
  stock_ratio: number;
  dispatch_hours: number;
  is_flash_deal: boolean;
  flash_deal_ends_at: string | null;
  product_images: ProductImage[];
  categories: { slug: string; name: string } | null;
  seller_id?: string | null;
  // Already returned by GET /products/{slug} (select("*")) but never
  // modeled here before — needed for StructuredData's rich-snippet markup
  // below, and brand for the same real-brand-instead-of-generic-label fix
  // already applied to ProductCard.
  rating: number;
  rating_count: number;
  brand?: string | null;
  unit_label?: string | null;
  pack_size?: string | null;
  sku?: string | null;
  // Set by the seller (or admin) on the product page — see
  // SellerProductForm/AdminProductForm's "Shipping & Returns" section.
  // Already returned by select("*") but never modeled here before.
  shipping_charge?: number;
  cod_available?: boolean;
  is_returnable?: boolean;
  return_policy?: string | null;
  return_window_days?: number;
}

export default function ProductDetail() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { addItem } = useCart();
  const { items: wishlistItems, toggle: toggleWishlist } = useWishlist();
  const { requireAuth, modalOpen, modalAction, closeModal } = useRequireAuth();

  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [quantity, setQuantity] = useState(1);
  const [adding, setAdding] = useState(false);

  // Mobile sticky buy bar: shown only while the inline Add to Cart / Buy Now
  // buttons are off screen, so there is never a duplicate pair in view.
  const ctaRef = useRef<HTMLDivElement>(null);
  const [showSticky, setShowSticky] = useState(false);
  useEffect(() => {
    const el = ctaRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setShowSticky(!entry.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
    // `loading` is a dependency because the buttons mount one render AFTER `product`
    // is set (loading flips later), so [product] alone attached to nothing.
  }, [product, loading]);

  // Always fetch by slug — GET /products/{slug} is a single indexed-column
  // lookup, so there's no real cost saved by the previous "check a
  // pre-loaded 500-product list first" shortcut, and removing it means
  // this page (and every other page) no longer needs that 500-row
  // prefetch to exist at all.
  useEffect(() => {
    setLoading(true);
    setError(null);

    api
      .get(`/products/${slug}`)
      .then((res) => setProduct(res.data))
      .catch(() => setError("Product not found"))
      .finally(() => setLoading(false));
  }, [slug]);

  // Reset page-local selections when navigating from one product to another.
  useEffect(() => {
    setQuantity(1);
  }, [slug]);

  const isWishlisted = product
    ? wishlistItems.some((w) => w.product_id === product.id)
    : false;

  const discount = product
    ? Math.round(((product.mrp - product.sale_price) / product.mrp) * 100)
    : 0;

  const images = product?.product_images?.length
    ? [...product.product_images].sort((a, b) => a.sort_order - b.sort_order)
    : [{ url: "https://placehold.co/600x600?text=JP%27s+Best+in+Town", is_primary: true, sort_order: 0 }];

  const outOfStock = !!product && product.stock_remaining <= 0;
  const lowStock =
    !!product && product.stock_remaining > 0 && product.stock_remaining <= 5;

  const handleAddToCart = () => {
    if (!product || product.stock_remaining <= 0) return;

    requireAuth(
      async () => {
        setAdding(true);
        try {
          await addItem(product.id, quantity);
        } finally {
          setAdding(false);
        }
      },
      {
        type: "add_to_cart",
        productId: product.id,
        quantity,
      },
      "cart"
    );
  };

  // "Buy Now" buys THIS product on its own: the item is handed to checkout
  // in router state and the cart is left untouched. It used to add the item
  // to the cart and open checkout, which checked out everything already in
  // the cart (and merged quantities if the product was in it), and for a
  // logged-out visitor lost the item entirely.
  const handleBuyNow = () => {
    if (!product || product.stock_remaining <= 0) return;

    const item: BuyNowItem = {
      product_id: product.id,
      quantity,
      products: {
        title: product.title,
        slug: product.slug,
        sale_price: product.sale_price,
        mrp: product.mrp,
        seller_id: product.seller_id ?? null,
        shipping_charge: product.shipping_charge ?? 0,
        unit_label: product.unit_label ?? null,
        pack_size: product.pack_size ?? null,
        product_images: images,
      },
    };

    requireAuth(
      () => navigate("/checkout", { state: { buyNow: item } }),
      { type: "buy_now", item },
      "buy"
    );
  };

  const handleToggleWishlist = () => {
    if (!product) return;

    requireAuth(
      () => toggleWishlist(product.id),
      { type: "add_to_wishlist", productId: product.id },
      "wishlist"
    );
  };

  if (loading) {
    return (
      <div className="flex h-[60vh] items-center justify-center">
        <Loader2 size={28} className="animate-spin text-pink" />
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <AlertCircle size={40} className="mx-auto mb-3 text-gray-300" />
        <h1 className="mb-2 font-display text-xl font-bold text-ink">
          Product not found
        </h1>
        <p className="mb-6 font-body text-sm text-muted">
          {error || "This product may have been removed."}
        </p>
        <Link
          to="/"
          className="rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white"
        >
          Back to home
        </Link>
      </div>
    );
  }

  const safeMaxQuantity = Math.max(1, product.stock_remaining);
  const displayQuantity = Math.min(quantity, safeMaxQuantity);

  return (
    <>
      {/* Neither of these existed on this page before — the one page that
          most needs per-product meta tags (title/description/OG image for
          sharing) and rich-snippet markup (star rating, price, stock
          status showing directly in Google search results) had neither,
          while both components already existed fully built and unused. */}
      <SEO
        title={product.title}
        description={product.description || `Buy ${product.title} online at JP's Best in Town. Check local availability and delivery slots.`}
        image={images[0]?.url}
        url={`${SITE_URL}/product/${product.slug}`}
        type="product"
        price={product.sale_price}
      />
      <StructuredData
        product={{
          ...product,
          description: product.description ?? undefined,
          brand: product.brand ?? undefined,
          sku: product.sku ?? undefined,
        }}
      />

    <div className="mx-auto max-w-lg px-4 py-4 md:max-w-6xl md:py-8">
      <div className="md:grid md:grid-cols-2 md:gap-10">
        {/* Images — real hover-zoom (desktop), swipe gestures + full-screen
            view (mobile), all already built in ImageGallery but never
            wired in here; this page was instead reimplementing a plainer
            version of the same thumbnail strip with none of that. Badges
            overlay on top via a wrapping relative container, since
            ImageGallery's own image sits flush at the top of its box with
            no offset — same top-3/left-3/right-3 placement as before. */}
        <div className="relative mb-4 md:mb-0">
          {product.is_flash_deal && (
            <span className="absolute left-3 top-3 z-10 rounded-full bg-pink px-3 py-1 font-body text-[10px] font-bold uppercase tracking-wider text-white">
              Flash Deal
            </span>
          )}

          {discount > 0 && (
            <span className="absolute right-3 top-3 z-10 rounded-full bg-sun px-2.5 py-1 font-body text-[10px] font-bold text-navy">
              {discount}% OFF
            </span>
          )}

          {/* Share — moved off the wishlist/share button row and onto the
              image itself (same circular-icon treatment ProductCard uses
              for its wishlist heart) so it's reachable without scrolling
              past the image first. Bottom-left, not bottom-right: on
              mobile ImageGallery already puts a "Tap to expand" pill at
              bottom-3 right-3 and swipe dots centered along the bottom,
              so right-3 or dead-center would sit on top of those. */}
          <button
            aria-label="Share this product"
            onClick={() => {
              if (navigator.share) {
                navigator.share({
                  title: product.title,
                  url: window.location.href,
                });
              } else {
                navigator.clipboard.writeText(window.location.href);
              }
            }}
            className={`absolute right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-gray-600 shadow-sm backdrop-blur-sm transition-colors hover:bg-white hover:text-pink ${discount > 0 ? "top-14" : "top-3"}`}
          >
            <Share2 size={16} />
          </button>

          <ImageGallery key={product.id} images={images} productName={product.title} />
        </div>

        {/* Info */}
        <div>
          <div className="mb-1 font-body text-[11px] font-semibold uppercase tracking-wide text-muted">
            {product.categories?.name || "Groceries"}
          </div>

          <h1 className="mb-2 font-display text-xl font-bold text-ink md:text-2xl">
            {product.title}
          </h1>

          {/* Same rating this page already reports to Google via
              StructuredData (aggregateRating) — it just wasn't visible
              anywhere a human looking at the page could see it. Same
              StarRating component and zero-rating guard ProductCard
              already uses, for consistency. */}
          {product.rating > 0 && product.rating_count > 0 && (
            <div className="mb-2 flex items-center gap-1.5">
              <StarRating rating={product.rating} size={15} />
              <span className="font-body text-sm font-semibold text-ink">{product.rating.toFixed(1)}</span>
              <span className="font-body text-xs text-muted">
                ({product.rating_count} {product.rating_count === 1 ? "rating" : "ratings"})
              </span>
            </div>
          )}

          <div className="mb-4 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold text-pink md:text-3xl">
              ₹{product.sale_price}
            </span>

            {product.mrp > product.sale_price && (
              <span className="font-body text-sm text-gray-400 line-through">
                ₹{product.mrp}
              </span>
            )}
            <span className="font-body text-xs font-medium text-muted">
              / {product.pack_size || product.unit_label || "pack"}
            </span>
          </div>
          {product.dispatch_hours > 0 && (
            <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
              Preparation time: {product.dispatch_hours} hours. Choose a delivery slot that allows enough preparation time.
            </p>
          )}

          {/* Stock / Loot meter */}
          {!outOfStock && (
            <div className="mb-4">
              <div className="mb-1 flex items-center justify-between">
                <span className="font-body text-[11px] font-semibold text-gray-600">
                  {lowStock ? "Only a few left" : "In stock"}
                </span>

                <span className="font-body text-[10px] text-gray-400">
                  {product.stock_remaining} / {product.stock_total}
                </span>
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
                <div
                  className={`h-full rounded-full transition-all ${
                    product.stock_ratio < 0.2 ? "bg-pink" : "bg-green-500"
                  }`}
                  style={{
                    width: `${Math.max(5, product.stock_ratio * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          {outOfStock && (
            <div className="mb-4 rounded-xl bg-red-50 p-3">
              <p className="font-body text-sm font-semibold text-pink">
                Out of stock
              </p>
            </div>
          )}

          {/* Pack size: each pack size is its own product, so this is
              display-only. Quantity below counts whole packs. */}
          {product.pack_size && (
            <div className="mb-4 flex items-center gap-2">
              <span className="font-body text-xs font-semibold text-gray-700">Pack size</span>
              <span className="rounded-full border border-navy bg-navy px-4 py-1.5 font-body text-sm font-semibold text-white">
                {product.pack_size}
              </span>
            </div>
          )}

          {/* Quantity */}
          <div className="mb-5 flex items-center gap-3">
            <span className="font-body text-xs font-semibold text-gray-700">
              Qty
            </span>

            <div className="flex items-center rounded-lg border border-gray-200">
              <button
                onClick={() =>
                  setQuantity((q) => Math.max(1, q - 1))
                }
                className="px-3 py-2 text-gray-500 hover:text-pink"
                disabled={displayQuantity <= 1}
              >
                <Minus size={14} />
              </button>

              <span className="min-w-[32px] text-center font-body text-sm font-semibold">
                {displayQuantity}
              </span>

              <button
                onClick={() =>
                  setQuantity((q) => Math.min(safeMaxQuantity, q + 1))
                }
                className="px-3 py-2 text-gray-500 hover:text-pink"
                disabled={displayQuantity >= safeMaxQuantity}
              >
                <Plus size={14} />
              </button>
            </div>
          </div>

          {/* Actions */}
          <div ref={ctaRef} className="mb-6 flex gap-3">
            <button
              onClick={handleAddToCart}
              disabled={outOfStock || adding}
              className="flex flex-1 items-center justify-center gap-2 rounded-full border-2 border-pink bg-white py-3 font-body text-sm font-bold text-pink transition-colors hover:bg-pink/5 disabled:opacity-40"
            >
              {adding ? (
                <Loader2 size={16} className="animate-spin" />
              ) : null}
              {outOfStock ? "Out of Stock" : "Add to Cart"}
            </button>

            <button
              onClick={handleBuyNow}
              disabled={outOfStock || adding}
              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-pink py-3 font-body text-sm font-bold text-white transition-colors hover:bg-pink/90 disabled:opacity-40"
            >
              Buy Now
            </button>
          </div>

          {/* Wishlist — Share now lives on the image itself, see above */}
          <div className="mb-6 flex gap-3">
            <button
              onClick={handleToggleWishlist}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-full border py-2.5 font-body text-xs font-semibold transition-colors ${
                isWishlisted
                  ? "border-pink-200 bg-pink-50 text-pink-600"
                  : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
              }`}
            >
              <Heart
                size={14}
                fill={isWishlisted ? "currentColor" : "none"}
              />
              {isWishlisted ? "Saved" : "Wishlist"}
            </button>
          </div>

          {/* Trust badges — reflects what THIS seller set on THIS product,
              not a generic sitewide claim. shipping_charge/is_returnable
              default to 0/true at the DB level, so an older product that
              predates this feature still renders correctly (free shipping,
              7-day returns) without needing a backfill. */}
          <div className="space-y-2 rounded-xl border border-gray-100 bg-gray-50 p-4">
            <div className="flex items-center gap-2 font-body text-xs text-gray-600">
              <Truck size={14} className="text-pink" />
              {product.shipping_charge && product.shipping_charge > 0
                ? `₹${product.shipping_charge} delivery charge for this item`
                : "Delivery slot options shown at checkout"}
            </div>

            <div className="flex items-center gap-2 font-body text-xs text-gray-600">
              <RotateCcw size={14} className={product.is_returnable === false ? "text-gray-400" : "text-pink"} />
              {product.is_returnable === false
                ? "Contact support for food quality or incorrect-item concerns"
                : product.return_policy || `${product.return_window_days ?? 7}-day easy return`}
            </div>

            <div className="flex items-center gap-2 font-body text-xs text-gray-600">
              <ShieldCheck size={14} className="text-pink" />
              Secure payments via Razorpay
            </div>
          </div>

          {/* Description */}
          {product.description && (
            <div className="mt-6">
              <h3 className="mb-2 font-display text-sm font-bold text-ink">
                Description
              </h3>

              <p className="whitespace-pre-line font-body text-xs leading-relaxed text-muted md:text-sm">
                {product.description}
              </p>
            </div>
          )}

          {/* Preserved from version 2: product reviews. */}
          <ProductReviews productId={product.id} />
        </div>
      </div>

      <LoginModal
        isOpen={modalOpen}
        onClose={closeModal}
        action={modalAction}
      />

      {showSticky && (
        <>
          <div className="h-16 md:hidden" aria-hidden="true" />
          <div className="fixed inset-x-0 bottom-16 z-40 flex items-center gap-3 border-t border-border bg-white/95 px-4 py-2.5 shadow-[0_-4px_16px_rgba(19,36,74,0.08)] backdrop-blur md:hidden">
            <div className="min-w-0">
              <p className="font-display text-lg font-bold leading-tight text-pink">₹{product.sale_price}</p>
              {discount > 0 && <p className="font-body text-[11px] leading-none text-muted line-through">₹{product.mrp}</p>}
            </div>
            <button
              onClick={handleAddToCart}
              disabled={outOfStock || adding}
              className="flex-1 rounded-full border-2 border-pink bg-white py-2.5 font-body text-sm font-bold text-pink disabled:opacity-40"
            >
              {outOfStock ? "Out of Stock" : "Add to Cart"}
            </button>
            <button
              onClick={handleBuyNow}
              disabled={outOfStock || adding}
              className="flex-1 rounded-full bg-pink py-2.5 font-body text-sm font-bold text-white disabled:opacity-40"
            >
              Buy Now
            </button>
          </div>
        </>
      )}

    </div>
    </>
  );
}
