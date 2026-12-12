import { friendlyError } from "../lib/errorMessage";
import { useState } from "react";
import { X } from "lucide-react";
import { api } from "../lib/api";

// Only these reasons are accepted. The backend enforces the same list.
const REASONS = [
  "Damaged or spoiled item",
  "Wrong item received",
  "Missing items",
];

interface ReturnRequestModalProps {
  isOpen: boolean;
  orderItemId: string;
  itemTitle: string;
  onClose: () => void;
  onSubmitted: () => void;
}

export default function ReturnRequestModal({
  isOpen,
  orderItemId,
  itemTitle,
  onClose,
  onSubmitted,
}: ReturnRequestModalProps) {
  const [type, setType] = useState<"return" | "exchange">("return");
  const [reason, setReason] = useState(REASONS[0]);
  const [details, setDetails] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  if (!isOpen) return null;

  const submit = async () => {
    setSubmitting(true);
    setError("");
    try {
      await api.post("/returns", {
        order_item_id: orderItemId,
        type,
        reason,
        details: details.trim() || null,
      });
      onSubmitted();
    } catch (err: any) {
      setError(friendlyError(err, "Couldn't submit your request. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="font-display text-base font-bold text-ink">Request Return / Exchange</h3>
            <p className="mt-0.5 font-body text-xs text-muted">{itemTitle}</p>
          </div>
          <button onClick={onClose} className="text-muted hover:text-ink">
            <X size={18} />
          </button>
        </div>

        <div className="mb-3 flex gap-2">
          {(["return", "exchange"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setType(t)}
              className={`flex-1 rounded-full border py-2 font-body text-xs font-semibold capitalize ${
                type === t ? "border-pink bg-pink/10 text-pink" : "border-border text-muted"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <label className="mb-1 block font-body text-xs font-semibold text-muted">Reason</label>
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="mb-3 w-full rounded-card border border-ink/10 p-2 font-body text-sm text-ink"
        >
          {REASONS.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>

        <label className="mb-1 block font-body text-xs font-semibold text-muted">
          Additional details (optional)
        </label>
        <textarea
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          rows={3}
          placeholder="Anything that'll help us process this faster..."
          className="mb-1 w-full rounded-card border border-ink/10 p-2 font-body text-sm text-ink"
        />

        {error && <p className="mb-2 font-body text-xs text-pink">{error}</p>}

        <div className="mt-3 flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 rounded-full border border-border py-2.5 font-body text-sm font-semibold text-gray-600 hover:bg-panel"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={submitting}
            className="flex-1 rounded-full bg-pink py-2.5 font-body text-sm font-bold text-white disabled:opacity-50"
          >
            {submitting ? "Submitting..." : "Submit request"}
          </button>
        </div>
      </div>
    </div>
  );
}
