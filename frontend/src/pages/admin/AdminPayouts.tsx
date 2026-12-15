import { inr } from "../../lib/format";
import { useEffect, useState } from "react";
import BrandedLoader from "../../components/BrandedLoader";
import EmptyState from "../../components/admin/EmptyState";
import { useToast } from "../../components/admin/Toast";
import { Wallet } from "lucide-react";
import { adminApi } from "../../lib/adminApi";

interface Payout {
  id: string;
  seller_id: string;
  order_id: string;
  order_item_id: string;
  amount: number;
  commission_amount: number;
  net_amount: number;
  status: string;
  created_at: string;
  sellers: { business_name: string } | null;
  order_items: { title_snapshot: string } | null;
}

interface CommissionConfig {
  default_rate: number;
  min_rate: number;
  max_rate: number;
}

export default function AdminPayouts() {
  const toast = useToast();
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [loading, setLoading] = useState(true);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [refDrafts, setRefDrafts] = useState<Record<string, string>>({});

  const [config, setConfig] = useState<CommissionConfig | null>(null);
  const [configDraft, setConfigDraft] = useState<CommissionConfig | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configError, setConfigError] = useState("");
  const [configSaved, setConfigSaved] = useState(false);

  const load = () => {
    adminApi.get<Payout[]>("/admin/sellers/payouts/pending").then((res) => {
      setPayouts(res.data);
      setLoading(false);
    });
  };

  const loadConfig = () => {
    adminApi.get<CommissionConfig>("/admin/sellers/commissions").then((res) => {
      setConfig(res.data);
      setConfigDraft(res.data);
    });
  };

  useEffect(() => {
    load();
    loadConfig();
  }, []);

  const markPaid = async (payoutId: string) => {
    const ref = (refDrafts[payoutId] || "").trim();
    if (!ref) return;
    setPayingId(payoutId);
    try {
      await adminApi.put(`/admin/sellers/payouts/${payoutId}/pay`, null, {
        params: { payment_reference: ref },
      });
      toast.success("Payout marked as paid.");
      load();
    } catch {
      toast.error("Couldn't mark that payout as paid — try again.");
    } finally {
      setPayingId(null);
    }
  };

  const saveConfig = async () => {
    if (!configDraft) return;
    setConfigError("");
    if (configDraft.min_rate > configDraft.default_rate || configDraft.default_rate > configDraft.max_rate) {
      setConfigError("Rates must satisfy min ≤ default ≤ max.");
      return;
    }
    setSavingConfig(true);
    setConfigSaved(false);
    try {
      await adminApi.put("/admin/sellers/commissions", configDraft);
      setConfigSaved(true);
      toast.success("Commission rate updated.");
      loadConfig();
    } catch {
      toast.error("Couldn't save the commission rate — try again.");
    } finally {
      setSavingConfig(false);
    }
  };

  if (loading) return <BrandedLoader label="Loading payouts..." />;

  const totalPending = payouts.reduce((sum, p) => sum + p.net_amount, 0);

  return (
    <div className="mx-auto max-w-[1800px]">
      <h1 className="mb-6 font-display text-2xl font-bold text-ink">Payouts & Commission</h1>

      {/* Commission config */}
      <div className="mb-8 rounded-card border border-border bg-white p-4">
        <h2 className="mb-1 font-display text-base font-bold text-ink">Platform commission rate</h2>
        <p className="mb-3 font-body text-xs text-muted">
          Applies as the default for new seller approvals. Existing sellers keep whatever rate was
          set when they were approved — update a seller individually from the Sellers tab to change theirs.
        </p>
        {configDraft && (
          <>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block font-body text-[11px] font-semibold text-muted">Min %</label>
                <input
                  type="number"
                  value={configDraft.min_rate}
                  onChange={(e) => setConfigDraft({ ...configDraft, min_rate: parseFloat(e.target.value) || 0 })}
                  className="w-full rounded-md border border-border px-2 py-1.5 font-body text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block font-body text-[11px] font-semibold text-muted">Default %</label>
                <input
                  type="number"
                  value={configDraft.default_rate}
                  onChange={(e) => setConfigDraft({ ...configDraft, default_rate: parseFloat(e.target.value) || 0 })}
                  className="w-full rounded-md border border-border px-2 py-1.5 font-body text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block font-body text-[11px] font-semibold text-muted">Max %</label>
                <input
                  type="number"
                  value={configDraft.max_rate}
                  onChange={(e) => setConfigDraft({ ...configDraft, max_rate: parseFloat(e.target.value) || 0 })}
                  className="w-full rounded-md border border-border px-2 py-1.5 font-body text-sm"
                />
              </div>
            </div>
            {configError && <p className="mt-2 font-body text-xs text-pink">{configError}</p>}
            {configSaved && !configError && (
              <p className="mt-2 font-body text-xs text-teal">Saved.</p>
            )}
            <button
              onClick={saveConfig}
              disabled={savingConfig || JSON.stringify(configDraft) === JSON.stringify(config)}
              className="mt-3 rounded-full bg-ink px-4 py-1.5 font-body text-xs font-bold text-white disabled:opacity-50"
            >
              {savingConfig ? "Saving..." : "Save commission rate"}
            </button>
          </>
        )}
      </div>

      {/* Pending payouts */}
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-display text-base font-bold text-ink">
          Pending payouts ({payouts.length})
        </h2>
        <p className="font-body text-sm font-semibold text-ink">Total: {inr(totalPending)}</p>
      </div>

      {payouts.length === 0 && (
        <EmptyState icon={Wallet} title="No pending payouts." description="Payouts owed to sellers will show up here once orders are delivered." />
      )}

      <div className="space-y-3">
        {payouts.map((p) => (
          <div key={p.id} className="rounded-card border border-border bg-white p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-body text-sm font-semibold text-ink">
                  {p.sellers?.business_name || "Unknown seller"}
                </p>
                <p className="font-body text-xs text-muted">
                  {p.order_items?.title_snapshot || "Item"} · {new Date(p.created_at).toLocaleDateString()}
                </p>
              </div>
              <div className="text-right">
                <p className="font-body text-sm font-bold text-ink">{inr(p.net_amount)}</p>
                <p className="font-body text-[11px] text-muted">
                  {inr(p.amount)} − {inr(p.commission_amount)} commission
                </p>
              </div>
            </div>
            <div className="mt-3 flex gap-2 border-t border-border pt-3">
              <input
                value={refDrafts[p.id] || ""}
                onChange={(e) => setRefDrafts((d) => ({ ...d, [p.id]: e.target.value }))}
                placeholder="Payment reference (UTR, transaction ID...)"
                className="flex-1 rounded-md border border-border px-2 py-1.5 font-body text-xs"
              />
              <button
                onClick={() => markPaid(p.id)}
                disabled={payingId === p.id || !(refDrafts[p.id] || "").trim()}
                className="shrink-0 rounded-full bg-pink px-4 py-1.5 font-body text-xs font-bold text-white disabled:opacity-50"
              >
                {payingId === p.id ? "Marking..." : "Mark Paid"}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
