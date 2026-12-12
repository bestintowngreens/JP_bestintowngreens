import { inr } from "../../lib/format";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";

export default function SellerEarnings() {
  const [payouts, setPayouts] = useState<any[]>([]);

  useEffect(() => {
    api.get("/seller/earnings").then((res) => setPayouts(res.data));
  }, []);

  const totalPaid = payouts.filter((p) => p.status === "paid").reduce((sum, p) => sum + p.net_amount, 0);
  const totalPending = payouts.filter((p) => p.status === "pending").reduce((sum, p) => sum + p.net_amount, 0);

  return (
    <div>
      <h1 className="mb-6 font-display text-2xl font-bold text-ink">Earnings</h1>

      <div className="mb-6 grid grid-cols-2 gap-4">
        <div className="rounded-card border border-border bg-white p-4">
          <p className="font-body text-xs text-muted">Total Paid</p>
          <p className="mt-1 font-display text-xl font-bold text-green-600">{inr(totalPaid)}</p>
        </div>
        <div className="rounded-card border border-border bg-white p-4">
          <p className="font-body text-xs text-muted">Pending</p>
          <p className="mt-1 font-display text-xl font-bold text-amber-600">{inr(totalPending)}</p>
        </div>
      </div>

      <div className="space-y-2">
        {payouts.map((p) => (
          <div key={p.id} className="flex items-center justify-between rounded-lg border border-border bg-white p-3">
            <div>
              <p className="font-body text-sm font-semibold text-ink">{inr(p.net_amount)} net</p>
              <p className="font-body text-xs text-muted">Commission: {inr(p.commission_amount)}</p>
            </div>
            <span className={`rounded-full px-2.5 py-0.5 font-body text-[10px] font-bold ${
              p.status === "paid" ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
            }`}>
              {p.status}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}