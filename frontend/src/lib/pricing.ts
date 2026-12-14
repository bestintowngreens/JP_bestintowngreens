import { CartItem } from "./types";

type PricedLine = Pick<CartItem, "quantity" | "products">;

// Delivery rules. Keep in step with backend/app/routers/orders.py.
export const MIN_ORDER_VALUE = 99; // minimum basket subtotal, ₹
export const FREE_DELIVERY_MIN = 499; // subtotal at which delivery is free, ₹
export const DELIVERY_FEE = 49; // charged below FREE_DELIVERY_MIN, ₹
export const PACKING_FEE = 10; // packing and handling, on every order, ₹
export const SAME_DAY_LEAD_MIN = 60; // same-day slot must start this many minutes from now
const SAME_DAY_CLOSE = 23 * 60 + 59; // same-day orders close at 11:59 PM India time

export function subtotalOf(items: PricedLine[]): number {
  return items.reduce((sum, i) => sum + i.products.sale_price * i.quantity, 0);
}

/**
 * Delivery fee for the whole order, decided by the basket subtotal: free at or
 * above FREE_DELIVERY_MIN, otherwise DELIVERY_FEE. A preview only — the backend
 * recalculates it and is the authority.
 */
export function shippingFor(items: PricedLine[]): number {
  const subtotal = subtotalOf(items);
  if (subtotal <= 0) return 0;
  return subtotal >= FREE_DELIVERY_MIN ? 0 : DELIVERY_FEE;
}

/** Current time in India, as minutes since midnight. */
export function istMinutesNow(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

/** A slot like "15:00-18:00" can still be booked for today. */
export function slotOpenToday(slot: string, nowMinutes: number = istMinutesNow()): boolean {
  if (nowMinutes >= SAME_DAY_CLOSE) return false;
  const startMinutes = Number(slot.slice(0, 2)) * 60 + Number(slot.slice(3, 5));
  return startMinutes >= nowMinutes + SAME_DAY_LEAD_MIN;
}
