import { friendlyError } from "../lib/errorMessage";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";

const STORAGE_KEY = "jp_best_in_town_coupon";
// Long enough that tapping "+" a few times sends one validation, not one
// per tap (the endpoint is limited to 20/minute per IP).
const REVALIDATE_DELAY_MS = 500;

function readStored(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStored(code: string | null) {
  try {
    if (code) sessionStorage.setItem(STORAGE_KEY, code);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable (private mode) — the coupon just won't survive a reload */
  }
}

/**
 * The shopper's coupon, shared by the bag and checkout.
 *
 * It used to be validated once in Cart.tsx and handed to Checkout through
 * router state, which meant: a page refresh silently dropped it, and the
 * discount was never recomputed when quantities changed (so a percentage or
 * minimum-order coupon could show a wrong total). Now the applied CODE is
 * kept in sessionStorage and re-validated against the current subtotal
 * whenever that changes. The backend still recomputes the real discount
 * from the code at order time — this is only the preview.
 *
 * Pass enabled=false for flows where a bag coupon doesn't apply (Buy Now).
 */
export function useCoupon(subtotal: number, enabled = true) {
  const [code, setCode] = useState<string | null>(() => (enabled ? readStored() : null));
  const [discount, setDiscount] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const seq = useRef(0);
  const announce = useRef(false);

  useEffect(() => {
    if (!enabled || !code) {
      setDiscount(0);
      return;
    }
    if (subtotal <= 0) return; // bag still loading / empty — don't judge the coupon yet

    const id = ++seq.current;
    const run = () => {
      api
        .post("/coupons/validate", { code, subtotal })
        .then((res) => {
          if (id !== seq.current) return; // a newer check superseded this one
          setDiscount(res.data.discount);
          if (announce.current) setMessage(`Applied — you saved ₹${res.data.discount}`);
        })
        .catch((err) => {
          if (id !== seq.current) return;
          const status = err?.response?.status;
          if (status && status >= 400 && status < 500 && status !== 429) {
            // The coupon really is no longer valid for this bag (expired,
            // below its minimum order after a quantity change, …).
            setDiscount(0);
            setCode(null);
            writeStored(null);
            setMessage(friendlyError(err, "Invalid coupon"));
          } else {
            // Rate limit / network / server trouble says nothing about the
            // coupon itself, so keep it and the last known discount.
            setMessage("Couldn't re-check your coupon just now.");
          }
        })
        .finally(() => {
          if (id === seq.current) announce.current = false;
        });
    };

    const timer = setTimeout(run, announce.current ? 0 : REVALIDATE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [code, subtotal, enabled]);

  const apply = useCallback(
    (raw: string) => {
      const next = raw.trim().toUpperCase();
      if (!next) return;
      setMessage(null);
      if (next === code && discount > 0) {
        setMessage(`Applied — you saved ₹${discount}`);
        return;
      }
      announce.current = true;
      writeStored(next);
      setCode(next);
    },
    [code, discount]
  );

  const remove = useCallback(() => {
    seq.current++; // cancel any in-flight check
    setCode(null);
    setDiscount(0);
    setMessage(null);
    writeStored(null);
  }, []);

  return { code: enabled ? code : null, discount: enabled ? discount : 0, message, apply, remove };
}
