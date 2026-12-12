// One canonical status→color mapping for the entire admin panel.
//
// WHY THIS EXISTS: every admin page previously invented its own colors
// for the same concepts — Products used teal/gray for published, Sellers
// used green/yellow/red, Returns used gold/purple/green. Worse, two of
// those — `bg-gold` and `bg-purple` — are aliased to #141414 (near-black)
// in tailwind.config.js ("gold reserved only for star ratings... purple:
// structure, not directly used by most components"), so badges built on
// them rendered as flat dark-gray instead of the distinct hue their name
// implies. An admin scanning a table for "what needs attention" should
// get that answer from color alone, instantly, on every page — that only
// works if the same color always means the same thing everywhere.
//
// DESIGN DECISION: status badges use a small standard semantic set
// (green/amber/red/gray) rather than only the brand tokens. The brand
// palette (tailwind.config.js) deliberately has just two real accents —
// pink as "the CTA/active-state accent" and teal as "success/delivered"
// — which is right for a storefront's marketing surface but isn't enough
// hues to distinguish success/pending/danger/neutral on a data-dense
// admin table without overloading pink to mean both "primary action" and
// "something's wrong." Teal is kept for success (it already carries that
// meaning); pending/danger/neutral get their own standard colors instead
// of misusing brand tokens that were never meant for this.
export type StatusTone = "success" | "warning" | "danger" | "neutral" | "info";

const TONE_CLASSES: Record<StatusTone, string> = {
  success: "bg-teal/10 text-teal",
  warning: "bg-amber-100 text-amber-700",
  danger: "bg-red-100 text-red-700",
  neutral: "bg-gray-100 text-gray-600",
  info: "bg-blue-100 text-blue-700",
};

// Every status string this admin panel actually produces, mapped once.
// Add new statuses here — not a one-off color choice on whichever page
// happens to render it first.
const STATUS_TONE_MAP: Record<string, StatusTone> = {
  // generic
  active: "success",
  approved: "success",
  published: "success",
  paid: "success",
  delivered: "success",
  completed: "success",
  ok: "success",

  pending: "warning",
  processing: "warning",
  requested: "warning",
  packed: "warning",
  shipped: "info",
  picked_up: "warning",
  needs_info: "warning",
  needs_revision: "warning",
  awaiting: "warning",

  rejected: "danger",
  cancelled: "danger",
  refunded: "danger",
  failed: "danger",
  suspended: "danger",
  down: "danger",
  stale: "danger",

  unpublished: "neutral",
  draft: "neutral",
  none: "neutral",
  unknown: "neutral",
};

export function getStatusTone(status: string): StatusTone {
  return STATUS_TONE_MAP[status?.toLowerCase()] ?? "neutral";
}

export default function StatusBadge({
  status,
  label,
}: {
  status: string;
  /** Override the displayed text — the color still comes from `status`. Defaults to `status` itself, capitalized. */
  label?: string;
}) {
  const tone = getStatusTone(status);
  const text = label ?? status.replace(/_/g, " ");
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-body text-xs font-bold capitalize ${TONE_CLASSES[tone]}`}
    >
      {text}
    </span>
  );
}
