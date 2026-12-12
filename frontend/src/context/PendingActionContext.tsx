import { createContext, useContext, useState, useCallback, ReactNode } from "react";
import { BuyNowItem } from "../lib/types";

export type PendingAction =
  | { type: "add_to_cart"; productId: string; quantity: number }
  | { type: "add_to_wishlist"; productId: string }
  | { type: "checkout" }
  // "Buy Now" from a logged-out visitor. Carries the product itself (the old
  // bare "checkout" action carried nothing, so after sign-in the shopper
  // landed on checkout without the item they had just chosen).
  | { type: "buy_now"; item: BuyNowItem }
  | { type: "go_to"; path: string };

interface PendingActionContextType {
  pendingAction: PendingAction | null;
  setPendingAction: (action: PendingAction | null) => void;
  clearPendingAction: () => void;
}

const STORAGE_KEY = "jp_best_in_town_pending_action";

function readFromStorage(): PendingAction | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const PendingActionContext = createContext<PendingActionContextType>({
  pendingAction: null,
  setPendingAction: () => {},
  clearPendingAction: () => {},
});

export function PendingActionProvider({ children }: { children: ReactNode }) {
  const [pendingAction, setPendingActionState] = useState<PendingAction | null>(readFromStorage);

  const setPendingAction = useCallback((action: PendingAction | null) => {
    setPendingActionState(action);
    if (action) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(action));
    else sessionStorage.removeItem(STORAGE_KEY);
  }, []);

  const clearPendingAction = useCallback(() => {
    setPendingActionState(null);
    sessionStorage.removeItem(STORAGE_KEY);
  }, []);

  return (
    <PendingActionContext.Provider value={{ pendingAction, setPendingAction, clearPendingAction }}>
      {children}
    </PendingActionContext.Provider>
  );
}

export const usePendingAction = () => useContext(PendingActionContext);