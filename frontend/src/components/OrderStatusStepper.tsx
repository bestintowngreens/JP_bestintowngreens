import { Check, X, RotateCcw } from "lucide-react";

// Mirrors ORDER_STATUSES / the linear happy-path in
// backend/app/core/order_state.py exactly — pending -> paid -> processing
// -> shipped -> delivered. Don't add stages here without adding them
// there first, or the bar will show progress the backend can't actually
// produce.
const STAGES = [
  { key: "pending", label: "Placed" },
  { key: "paid", label: "Confirmed" },
  { key: "processing", label: "Processing" },
  { key: "shipped", label: "Shipped" },
  { key: "delivered", label: "Delivered" },
] as const;

export default function OrderStatusStepper({ status }: { status: string }) {
  // cancelled and refunded are terminal exceptions in the backend's state
  // machine, not points on the linear pending->delivered path (an order
  // can be cancelled from three different earlier stages) — so they get
  // their own banner instead of pretending to be "further along" or
  // "further back" on a bar that doesn't apply to them.
  if (status === "cancelled") {
    return (
      <div className="flex items-center gap-2 rounded-md bg-panel px-3 py-2">
        <X size={14} className="text-muted" />
        <span className="font-body text-xs font-semibold text-muted">Order cancelled</span>
      </div>
    );
  }
  if (status === "refunded") {
    return (
      <div className="flex items-center gap-2 rounded-md bg-panel px-3 py-2">
        <RotateCcw size={14} className="text-teal" />
        <span className="font-body text-xs font-semibold text-teal">Refunded</span>
      </div>
    );
  }

  const currentIndex = STAGES.findIndex((s) => s.key === status);

  return (
    <div className="flex items-center">
      {STAGES.map((stage, i) => {
        const done = currentIndex >= 0 && i <= currentIndex;
        const isLast = i === STAGES.length - 1;
        return (
          <div key={stage.key} className={`flex items-center ${isLast ? "" : "flex-1"}`}>
            <div className="flex flex-col items-center gap-1">
              <div
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                  done ? "border-pink bg-pink text-white" : "border-border bg-white text-transparent"
                }`}
              >
                <Check size={11} strokeWidth={3} />
              </div>
              <span
                className={`whitespace-nowrap font-body text-[10px] font-semibold ${
                  done ? "text-ink" : "text-muted"
                }`}
              >
                {stage.label}
              </span>
            </div>
            {!isLast && (
              <div className={`mx-1 h-0.5 flex-1 ${i < currentIndex ? "bg-pink" : "bg-border"}`} />
            )}
          </div>
        );
      })}
    </div>
  );
}
