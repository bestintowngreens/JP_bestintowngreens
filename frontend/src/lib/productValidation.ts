/**
 * Mirrors backend/app/core/product_fields.py::validate_product_pricing.
 *
 * Kept in one place and imported by both AdminProductForm and
 * SellerProductForm so the two forms can never silently drift on what
 * counts as a valid price — the previous version of this codebase had
 * this check written out twice (once, only on the seller form) and the
 * backend enforced neither, so a slipped edit to one copy wouldn't touch
 * the other. This is a client-side convenience only: the backend is the
 * actual source of truth and re-validates independently on every write.
 */
export function validateProductPricing(mrp: number, salePrice: number): string | null {
  if (!Number.isFinite(mrp) || mrp <= 0) return "MRP must be greater than 0.";
  if (!Number.isFinite(salePrice) || salePrice <= 0) return "Sale price must be greater than 0.";
  if (salePrice > mrp) return `Sale price (₹${salePrice}) can't be higher than MRP (₹${mrp}).`;
  return null;
}

/**
 * Mirrors backend/app/core/product_fields.py::validate_product_shipping_and_returns.
 * Same client-side-convenience-only caveat as validateProductPricing above —
 * the backend re-validates independently on every write.
 */
// Mirror backend settings PRODUCT_MAX_SHIPPING_CHARGE / PRODUCT_MAX_RETURN_WINDOW_DAYS
// (backend/app/core/config.py). Keep in sync; the backend is authoritative.
export const MAX_SHIPPING_CHARGE = 199;
export const MAX_RETURN_WINDOW_DAYS = 7;

export function validateShippingAndReturns(
  shippingCharge: number,
  isReturnable: boolean,
  returnWindowDays: number
): string | null {
  if (!Number.isFinite(shippingCharge) || shippingCharge < 0) return "Shipping charge can't be negative.";
  if (isReturnable && (!Number.isFinite(returnWindowDays) || returnWindowDays < 1)) {
    return "Return window must be at least 1 day.";
  }
  if (shippingCharge > MAX_SHIPPING_CHARGE) return `Shipping charge can't be more than ₹${MAX_SHIPPING_CHARGE}.`;
  if (isReturnable && returnWindowDays > MAX_RETURN_WINDOW_DAYS) {
    return `Return window can't be more than ${MAX_RETURN_WINDOW_DAYS} days.`;
  }
  return null;
}
