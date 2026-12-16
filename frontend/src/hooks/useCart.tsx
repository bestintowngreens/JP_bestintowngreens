import { friendlyError } from "../lib/errorMessage";
import { createContext, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { api } from "../lib/api";
import { CartItem } from "../lib/types";
import { supabase } from "../lib/supabaseClient";
import { useToast } from "../context/ToastContext";

interface CartContextValue {
  items: CartItem[];
  itemCount: number;
  loading: boolean;
  /** Set when the last load of the cart itself failed — lets Cart.tsx
   *  show "couldn't load your bag" instead of a bare "your bag is empty"
   *  that misrepresents a fetch failure as an actually-empty cart. */
  loadError: string | null;
  refresh: () => Promise<void>;
  addItem: (productId: string, quantity?: number) => Promise<void>;
  addPack: (comboId: string, quantity?: number) => Promise<void>;
  updateQuantity: (itemId: string, quantity: number) => Promise<void>;
  removeItem: (itemId: string) => Promise<void>;
}

const CartContext = createContext<CartContextValue | undefined>(undefined);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  // Starts TRUE: until the first load finishes we genuinely don't know
  // what's in the bag. It used to start false, so every hard load of /cart
  // or /checkout briefly rendered "Your bag is empty".
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { showToast } = useToast();
  // Only the LATEST refresh may write state. Refreshes overlap constantly
  // (every quantity tap, every auth event) and an older response arriving
  // late used to overwrite a newer one.
  const latestRefresh = useRef(0);

  // silent: reload in the background without showing the loading state.
  const refresh = async (opts: { silent?: boolean } = {}) => {
    const silent = !!opts.silent;
    const mine = ++latestRefresh.current;
    const { data: session } = await supabase.auth.getSession();
    if (mine !== latestRefresh.current) return;
    if (!session.session) {
      setItems([]);
      setLoadError(null);
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const res = await api.get<CartItem[]>("/cart");
      if (mine !== latestRefresh.current) return;
      setItems(res.data);
      setLoadError(null);
    } catch (err: any) {
      if (mine !== latestRefresh.current) return;
      setLoadError(friendlyError(err, "Couldn't load your bag. Please try again."));
    } finally {
      if (!silent && mine === latestRefresh.current) setLoading(false);
    }
  };

  // Same reasoning as useWishlist.tsx: 401/422 are "not signed in" and
  // the caller already redirects to login for those, so only toast for
  // failures that would otherwise have no visible effect at all — e.g.
  // clicking "Add to Bag" and having nothing happen, with no indication
  // why.
  const notifyUnlessAuthIssue = (err: any) => {
    const status = err?.response?.status;
    if (status !== 401 && status !== 422) {
      showToast(friendlyError(err, "Couldn't update your bag. Please try again."));
    }
  };

  useEffect(() => {
    refresh();
    const { data: sub } = supabase.auth.onAuthStateChange(() => refresh());
    return () => sub.subscription.unsubscribe();
  }, []);

  const addItem = async (productId: string, quantity = 1) => {
    try {
      await api.post("/cart", { product_id: productId, quantity });
      await refresh();
    } catch (err: any) {
      notifyUnlessAuthIssue(err);
      throw err;
    }
  };

  const addPack = async (comboId: string, quantity = 1) => {
    try {
      await api.post("/cart", { combo_id: comboId, quantity });
      await refresh();
    } catch (err: any) {
      notifyUnlessAuthIssue(err);
      throw err;
    }
  };

  // Quantity and removal show on screen at once, and the action returns straight
  // away, so the buttons are free again. The server call runs behind it and the bag
  // reloads quietly to confirm. If the server call fails, the bag goes back to how it
  // was and the error is shown.
  const updateQuantity = async (itemId: string, quantity: number) => {
    const before = items;
    setItems((cur) => cur.map((i) => (i.id === itemId ? { ...i, quantity } : i)));
    api
      .patch(`/cart/${itemId}`, null, { params: { quantity } })
      .then(() => refresh({ silent: true }))
      .catch((err: any) => {
        setItems(before);
        notifyUnlessAuthIssue(err);
      });
  };

  const removeItem = async (itemId: string) => {
    const before = items;
    setItems((cur) => cur.filter((i) => i.id !== itemId));
    api
      .delete(`/cart/${itemId}`)
      .then(() => refresh({ silent: true }))
      .catch((err: any) => {
        setItems(before);
        notifyUnlessAuthIssue(err);
      });
  };

  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);

  return (
    <CartContext.Provider
      value={{ items, itemCount, loading, loadError, refresh, addItem, addPack, updateQuantity, removeItem }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
