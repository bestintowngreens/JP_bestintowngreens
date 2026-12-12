import { friendlyError } from "../lib/errorMessage";
import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { api } from "../lib/api";
import { supabase } from "../lib/supabaseClient";
import { useToast } from "../context/ToastContext";

interface WishlistItem {
  id: string;
  product_id: string;
  products: {
    id: string;
    title: string;
    slug: string;
    sale_price: number;
    mrp: number;
    stock_remaining: number;
    product_images: { url: string; is_primary?: boolean }[];
  };
}

interface WishlistContextValue {
  items: WishlistItem[];
  productIds: Set<string>;
  loading: boolean;
  /** Set when the last load of the wishlist itself failed (not an
   *  individual add/remove) — e.g. show a "couldn't load your wishlist,
   *  try again" banner on the Wishlist page instead of a bare empty
   *  state that looks like the person just has no saved items. */
  loadError: string | null;
  toggle: (productId: string) => Promise<void>;
  remove: (productId: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const WishlistContext = createContext<WishlistContextValue | undefined>(undefined);

export function WishlistProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<WishlistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { showToast } = useToast();

  const refresh = async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      setItems([]);
      setLoadError(null);
      setLoading(false);
      return;
    }
    try {
      const res = await api.get<WishlistItem[]>("/wishlist");
      setItems(res.data);
      setLoadError(null);
    } catch (err: any) {
      setItems([]);
      setLoadError(friendlyError(err, "Couldn't load your wishlist. Please refresh the page."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    const { data: sub } = supabase.auth.onAuthStateChange(() => refresh());
    return () => sub.subscription.unsubscribe();
  }, []);

  const productIds = new Set(items.map((i) => i.product_id));

  // 401/422 mean "not signed in" — callers (ProductCard, ProductDetail)
  // already catch that specifically and redirect to login, so toasting
  // here too would just say the same thing twice. Anything else (network
  // error, 500, product no longer exists) has no other way to reach the
  // person — the click just silently does nothing without this — so it
  // gets a toast, and the error is still rethrown so callers' own
  // handling (e.g. the login redirect) keeps working unchanged.
  const notifyUnlessAuthIssue = (err: any) => {
    const status = err?.response?.status;
    if (status !== 401 && status !== 422) {
      showToast(friendlyError(err, "Couldn't update your wishlist. Please try again."));
    }
  };

  const toggle = async (productId: string) => {
    try {
      if (productIds.has(productId)) {
        await api.delete(`/wishlist/${productId}`);
      } else {
        await api.post("/wishlist", { product_id: productId });
      }
      await refresh();
    } catch (err: any) {
      notifyUnlessAuthIssue(err);
      throw err;
    }
  };

  // BUGFIX: Wishlist.tsx calls `remove(product.id)` and destructures
  // `remove`/`loading` from this hook, but neither ever existed here —
  // only `toggle` did. Clicking "Remove from wishlist" or "Move to Bag"
  // on the wishlist page threw `remove is not a function` at runtime.
  // `remove` is just a one-directional version of toggle's delete branch.
  const remove = async (productId: string) => {
    try {
      await api.delete(`/wishlist/${productId}`);
      await refresh();
    } catch (err: any) {
      notifyUnlessAuthIssue(err);
      throw err;
    }
  };

  return (
    <WishlistContext.Provider value={{ items, productIds, loading, loadError, toggle, remove, refresh }}>
      {children}
    </WishlistContext.Provider>
  );
}

export function useWishlist() {
  const ctx = useContext(WishlistContext);
  if (!ctx) throw new Error("useWishlist must be used within WishlistProvider");
  return ctx;
}