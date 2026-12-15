import { FormEvent, useEffect, useState } from "react";
import { adminApi } from "../../lib/adminApi";
import { friendlyError } from "../../lib/errorMessage";
import { useToast } from "../../components/admin/Toast";

// The default markup used for every product that does not have its own.
export default function AdminPricingSettings() {
  const toast = useToast();
  const [markup, setMarkup] = useState("42");
  const [saved, setSaved] = useState("42");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    adminApi
      .get<{ default_markup_pct: number }>("/admin/pricing-settings")
      .then((r) => {
        setMarkup(String(r.data.default_markup_pct));
        setSaved(String(r.data.default_markup_pct));
      })
      .catch((err) => toast.error(friendlyError(err, "Couldn't load the pricing setting")))
      .finally(() => setLoading(false));
    // toast is stable for the page's lifetime; load once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = parseFloat(markup);
  const valid = !Number.isNaN(value) && value >= 0 && value <= 200;
  const example = valid ? Math.round((40 * (100 + value)) / 100) : null;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) {
      toast.error("Enter a markup between 0% and 200%.");
      return;
    }
    setSaving(true);
    try {
      await adminApi.patch("/admin/pricing-settings", { default_markup_pct: value });
      setSaved(String(value));
      toast.success(`Default markup set to ${value}%.`);
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't save the markup"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1800px] space-y-6 p-4 md:p-6">
      <div>
        <h1 className="font-body text-2xl font-extrabold text-ink">Pricing</h1>
        <p className="mt-1 font-body text-sm text-ink/60">
          The suggested selling price is the market price plus a markup. Products use this default unless they have
          their own markup.
        </p>
      </div>

      <form onSubmit={save} className="max-w-xl space-y-4 rounded-xl border border-border bg-white p-5">
        <div>
          <label className="mb-1 block font-body text-sm font-semibold text-ink/70" htmlFor="default-markup">
            Default markup (%)
          </label>
          <input
            id="default-markup"
            type="number"
            min={0}
            max={200}
            step={0.5}
            disabled={loading}
            value={markup}
            onChange={(e) => setMarkup(e.target.value)}
            className="w-full rounded-md border border-ink/15 px-3 py-2.5 font-mono text-sm disabled:opacity-50"
          />
          <p className="mt-1 font-body text-xs text-ink/50">Allowed range: 0% to 200%.</p>
        </div>

        <div className="rounded-lg bg-brand-green/5 p-3 font-body text-sm">
          {valid && example !== null ? (
            <p>
              Example: a market price of ₹40 gives a suggested selling price of <b>₹{example}</b>.
            </p>
          ) : (
            <p className="text-red-600">Enter a markup between 0% and 200% to see an example.</p>
          )}
        </div>

        <p className="font-body text-xs text-ink/60">
          Saving does not change any live price. Each product keeps its selling price until you approve the suggested one
          on its edit page.
        </p>

        <button
          type="submit"
          disabled={saving || loading || !valid || markup === saved}
          className="rounded-lg bg-brand-green px-4 py-2.5 font-body text-sm font-semibold text-white disabled:opacity-40"
        >
          {saving ? "Saving…" : "Save markup"}
        </button>
      </form>
    </div>
  );
}
