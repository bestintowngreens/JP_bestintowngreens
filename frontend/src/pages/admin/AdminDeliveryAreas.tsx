import { friendlyError } from "../../lib/errorMessage";
import { useEffect, useState } from "react";
import BrandedLoader from "../../components/BrandedLoader";
import ConfirmModal from "../../components/ConfirmModal";
import EmptyState from "../../components/admin/EmptyState";
import { useToast } from "../../components/admin/Toast";
import { MapPin, Plus, Trash2 } from "lucide-react";
import { adminApi } from "../../lib/adminApi";

interface DeliveryArea {
  pincode: string;
  area_name: string;
  city: string;
  is_active: boolean;
}

export default function AdminDeliveryAreas() {
  const toast = useToast();
  const [areas, setAreas] = useState<DeliveryArea[]>([]);
  const [loading, setLoading] = useState(true);
  const [pincode, setPincode] = useState("");
  const [areaName, setAreaName] = useState("");
  const [city, setCity] = useState("");
  const [saving, setSaving] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const [busyPin, setBusyPin] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeliveryArea | null>(null);

  const load = async () => {
    try {
      const { data } = await adminApi.get<{ items: DeliveryArea[] }>("/admin/delivery-areas");
      setAreas(data.items);
    } catch (err: any) {
      toast.error(friendlyError(err, "Couldn't load delivery areas"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  // Once a full 6-digit PIN is typed, fetch its areas and district.
  useEffect(() => {
    if (!/^\d{6}$/.test(pincode)) {
      setLookupNote(null);
      return;
    }
    let cancelled = false;
    setLookingUp(true);
    setLookupNote(null);
    adminApi
      .get<{ city: string; state: string; area_name: string }>("/admin/delivery-areas/lookup", { params: { pincode } })
      .then(({ data }) => {
        if (cancelled) return;
        setAreaName(data.area_name);
        setCity(data.city);
        const count = data.area_name.split(",").length;
        setLookupNote(`Found ${count} area${count > 1 ? "s" : ""}. Edit them if needed.`);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setLookupNote(friendlyError(err, "Couldn't fetch areas. Type them manually."));
      })
      .finally(() => {
        if (!cancelled) setLookingUp(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pincode]);

  const add = async () => {
    if (!/^\d{6}$/.test(pincode.trim()) || !areaName.trim() || !city.trim()) {
      toast.error("Enter a 6-digit PIN, area name and city");
      return;
    }
    setSaving(true);
    try {
      await adminApi.post("/admin/delivery-areas", {
        pincode: pincode.trim(),
        area_name: areaName.trim(),
        city: city.trim(),
        is_active: true,
      });
      const existed = areas.some((a) => a.pincode === pincode.trim());
      toast.success(existed ? `Updated PIN ${pincode.trim()}` : `Added PIN ${pincode.trim()}`);
      setPincode("");
      setAreaName("");
      setCity("");
      setLookupNote(null);
      await load();
    } catch (err: any) {
      toast.error(friendlyError(err, "Couldn't add that PIN code"));
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (area: DeliveryArea) => {
    setBusyPin(area.pincode);
    try {
      await adminApi.patch(`/admin/delivery-areas/${area.pincode}`, { is_active: !area.is_active });
      setAreas((prev) =>
        prev.map((a) => (a.pincode === area.pincode ? { ...a, is_active: !a.is_active } : a))
      );
    } catch (err: any) {
      toast.error(friendlyError(err, "Couldn't update that PIN code"));
    } finally {
      setBusyPin(null);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      await adminApi.delete(`/admin/delivery-areas/${target.pincode}`);
      toast.success(`Removed PIN ${target.pincode}`);
      await load();
    } catch (err: any) {
      toast.error(friendlyError(err, "Couldn't remove that PIN code"));
    }
  };

  if (loading) return <BrandedLoader />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-ink">Delivery areas</h1>
        <p className="mt-1 font-body text-sm text-gray-500">
          Customers can only order to PIN codes that are on and listed here. Turn a PIN off to pause deliveries there.
        </p>
      </div>

      <div className="rounded-card border border-border bg-white p-4">
        <h2 className="mb-3 font-body text-sm font-semibold text-ink">Add a PIN code</h2>
        <div className="grid gap-3 sm:grid-cols-[140px_1fr_1fr_auto]">
          <input
            value={pincode}
            onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="PIN (6 digits)"
            inputMode="numeric"
            className="rounded-lg border border-border px-3 py-2 font-body text-sm"
          />
          <input
            value={areaName}
            onChange={(e) => setAreaName(e.target.value)}
            placeholder="Areas, separated by comma or /"
            className="rounded-lg border border-border px-3 py-2 font-body text-sm"
          />
          <input
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="City"
            className="rounded-lg border border-border px-3 py-2 font-body text-sm"
          />
          <button
            onClick={add}
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand-green px-4 py-2 font-body text-sm font-semibold text-white disabled:opacity-60"
          >
            <Plus size={14} /> Add
          </button>
        </div>
        <p className="mt-2 font-body text-xs text-gray-500">
          {lookingUp
            ? "Fetching areas for this PIN…"
            : lookupNote || "Type a 6-digit PIN and the areas and city fill in automatically. Separate several areas with a comma or /."}
        </p>
      </div>

      {areas.length === 0 ? (
        <EmptyState
          icon={MapPin}
          title="No delivery PIN codes yet"
          description="Add the PIN codes you deliver to. Until one is on, customers can't place orders."
        />
      ) : (
        <div className="overflow-hidden rounded-card border border-border bg-white">
          <table className="w-full text-left font-body text-sm">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="px-4 py-2 font-semibold">PIN</th>
                <th className="px-4 py-2 font-semibold">Area</th>
                <th className="px-4 py-2 font-semibold">City</th>
                <th className="px-4 py-2 font-semibold">Status</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {areas.map((a) => (
                <tr key={a.pincode} className="border-t border-border">
                  <td className="px-4 py-2 font-medium text-ink">{a.pincode}</td>
                  <td className="px-4 py-2 text-ink">{a.area_name}</td>
                  <td className="px-4 py-2 text-gray-500">{a.city}</td>
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-semibold ${
                          a.is_active ? "bg-brand-green/15 text-brand-green" : "bg-gray-50 text-gray-500"
                        }`}
                      >
                        {a.is_active ? "Delivering" : "Paused"}
                      </span>
                      <button
                        onClick={() => toggle(a)}
                        disabled={busyPin === a.pincode}
                        className="rounded-lg border border-border px-3 py-1 text-xs font-semibold text-ink hover:bg-gray-50 disabled:opacity-60"
                      >
                        {busyPin === a.pincode ? "Saving…" : a.is_active ? "Pause" : "Resume"}
                      </button>
                    </div>
                  </td>
                  <td className="px-4 py-2 text-right">
                    <button
                      onClick={() => setDeleteTarget(a)}
                      className="rounded-lg p-2 text-gray-500 hover:text-red-600"
                      aria-label={`Remove ${a.pincode}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmModal
        isOpen={!!deleteTarget}
        title={`Remove PIN ${deleteTarget?.pincode ?? ""}?`}
        message="Customers won't be able to order to this PIN. If it has past orders, it can't be removed; pause it instead."
        confirmLabel="Remove" danger
        onConfirm={remove}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
