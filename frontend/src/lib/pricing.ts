import { CartItem } from "./types";

type PricedLine = Pick<CartItem, "quantity" | "products">;

export function subtotalOf(items: PricedLine[]): number {
  return items.reduce((sum, i) => sum + i.products.sale_price * i.quantity, 0);
}

/**
 * Shipping preview for a set of lines.
 *
 * A basket can span several sellers and each ships their own items
 * separately, so shipping is charged once per seller — the HIGHEST
 * shipping_charge among that seller's lines — and summed across sellers.
 * This mirrors the grouping backend/app/routers/orders.py create_order()
 * uses. It is only a PREVIEW: the backend recomputes it and is the
 * authority, which is why the amount Razorpay is opened with comes from
 * the server response, not from here.
 *
 * Lives here (rather than inside Checkout) so the bag and checkout show
 * the same number instead of the bag omitting shipping and checkout
 * springing it on the shopper.
 */
export function shippingFor(items: PricedLine[]): number {
  // One delivery charge per basket: the highest product charge in the cart.
  // Must match backend orders.create_order (max over cart, not a sum).
  let max = 0;
  for (const i of items) {
    const charge = Number(i.products.shipping_charge) || 0;
    if (charge > max) max = charge;
  }
  return Math.round(max * 100) / 100;
}
