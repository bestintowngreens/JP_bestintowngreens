import { useState } from "react";
import { usePendingAction, PendingAction } from "../context/PendingActionContext";
import { useAuth } from "../context/AuthContext";

export type LoginModalActionType = "cart" | "wishlist" | "buy" | "address" | "general";

/**
 * Wraps an action with an auth check.
 * If the user is logged in, the action executes immediately.
 * If logged out, the intended action is preserved via PendingActionContext
 * and a LoginModal is opened over the current page (rather than
 * navigating away to /login) — after a successful sign-in, the pending
 * action auto-executes and the modal closes, so the person never leaves
 * the page they were on.
 *
 * Usage in ProductDetail:
 *   const { requireAuth, modalOpen, modalAction, closeModal } = useRequireAuth();
 *
 *   const handleAddToCart = () => {
 *     requireAuth(
 *       () => addToCart(product.id, quantity),
 *       { type: "add_to_cart", productId: product.id, quantity },
 *       "cart"
 *     );
 *   };
 *
 *   // ...in JSX:
 *   <LoginModal isOpen={modalOpen} onClose={closeModal} action={modalAction} />
 */
export function useRequireAuth() {
  const { isLoggedIn } = useAuth();
  const { setPendingAction } = usePendingAction();
  const [modalOpen, setModalOpen] = useState(false);
  const [modalAction, setModalAction] = useState<LoginModalActionType>("general");

  const requireAuth = (
    action: () => void | Promise<void>,
    fallbackAction?: PendingAction,
    modalActionType: LoginModalActionType = "general"
  ) => {
    if (isLoggedIn) {
      // Already authenticated — execute immediately. Swallow here only
      // to avoid an unhandled-promise-rejection console warning — the
      // action itself (addItem/toggle/remove in useCart/useWishlist)
      // is responsible for showing the person a real error message
      // before it rethrows.
      Promise.resolve(action()).catch(() => {});
      return;
    }

    // Not authenticated — preserve intent and open the login modal
    // in place, instead of navigating to a separate page.
    if (fallbackAction) {
      setPendingAction(fallbackAction);
    }
    setModalAction(modalActionType);
    setModalOpen(true);
  };

  return { requireAuth, modalOpen, modalAction, closeModal: () => setModalOpen(false) };
}