// Packs are delivered tomorrow morning when ordered before 11:59 PM IST, otherwise the morning after.
export const PACK_SLOT = "09:00-12:00";

function istParts(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  return { y: +get("year"), m: +get("month"), d: +get("day"), minutes: +get("hour") * 60 + +get("minute") };
}

/** The date (YYYY-MM-DD, IST) a pack order is delivered on. */
export function packDeliveryDate(now: Date = new Date()): string {
  const { y, m, d, minutes } = istParts(now);
  const before = minutes < 23 * 60 + 59;
  const base = new Date(Date.UTC(y, m - 1, d));
  base.setUTCDate(base.getUTCDate() + (before ? 1 : 2));
  return base.toISOString().slice(0, 10);
}

/** Customer-facing delivery promise for packs. */
export function packDeliveryLabel(now: Date = new Date()): string {
  const { minutes } = istParts(now);
  return minutes < 23 * 60 + 59 ? "Delivered tomorrow morning" : "Delivered the morning after tomorrow";
}

export const PACK_CUTOFF_NOTE = "Packs are delivered tomorrow morning (9 AM to 12 PM) if ordered before 11:59 PM. Later orders go out the morning after.";
