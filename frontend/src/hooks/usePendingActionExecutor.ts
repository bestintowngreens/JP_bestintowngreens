import { useNavigate } from "react-router-dom";
import { usePendingAction } from "../context/PendingActionContext";
import { useCart } from "./useCart";
import { api } from "../lib/api";

/**
 * Single source of truth for "what happens after a successful login when
 * there's a pending action" — used by both the full-page Login.tsx and
 * LoginModal.tsx. Before this existed, this switch-case logic lived only
 * inside Login.tsx; LoginModal had no equivalent at all, so a login
 * completed through the modal wouldn't add the item to cart/wishlist the
 * way the page flow did. One shared implementation means both surfaces
 * behave identically, and a future change here can't accidentally apply
 * to only one of them.
 */
export function usePendingActionExecutor() {
  const navigate = useNavigate();
  const { pendingAction, clearPendingAction } = usePendingAction();
  const { refresh: refreshCart } = useCart();

  /**
   * Returns true if a pending action existed and was executed
   * (successfully or not — errors are re-thrown for the caller to
   * surface, since Login.tsx and LoginModal.tsx show errors differently).
   * Returns false if there was no pending action at all, so the caller
   * knows to fall back to its own default navigation.
   */
  const executePendingAction = async (): Promise<boolean> => {
    if (!pendingAction) return false;

    try {
      switch (pendingAction.type) {
        case "add_to_cart":
          await api.post("/cart", {
            product_id: pendingAction.productId,
            quantity: pendingAction.quantity,
          });
          await refreshCart();
          clearPendingAction();
          navigate("/cart", { replace: true });
          return true;

        case "add_to_wishlist":
          await api.post("/wishlist", { product_id: pendingAction.productId });
          clearPendingAction();
          navigate("/wishlist", { replace: true });
          return true;

        case "checkout":
          // Legacy value — kept so an action stored in sessionStorage by an
          // older build still resolves. New code uses "buy_now".
          clearPendingAction();
          navigate("/checkout", { replace: true });
          return true;

        case "buy_now":
          clearPendingAction();
          navigate("/checkout", { replace: true, state: { buyNow: pendingAction.item } });
          return true;

        case "go_to":
          clearPendingAction();
          navigate(pendingAction.path, { replace: true });
          return true;
      }
    } catch (err) {
      clearPendingAction();
      throw err;
    }
  };

  return { executePendingAction, hasPendingAction: !!pendingAction };
}
