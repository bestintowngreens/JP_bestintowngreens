import { friendlyError } from "../../lib/errorMessage";
import { useEffect, useMemo, useState } from "react";
import BrandedLoader from "../../components/BrandedLoader";
import { useToast } from "../../components/admin/Toast";
import { Clock, Save } from "lucide-react";
import { adminApi } from "../../lib/adminApi";

const SLOTS = [
  { code: "within-4-hours", label: "Express · within 4 hrs" },
  { code: "09:00-12:00", label: "Morning · 9 am – 12 pm" },
  { code: "12:00-15:00", label: "Afternoon · 12 – 3 pm" },
  { code: "15:00-18:00", label: "Evening · 3 – 6 pm" },
  { code: "18:00-21:00", label: "Night · 6 – 9 pm" },
];

interface Area {
  pincode: string;
  area_name: string;
  city: string;
  is_active: boolean;
}

interface SlotRow {
  pincode: string;
  delivery_date: string;
  slot_code: string;
  capacity: number;
  reserved_orders: number;
  is_active: boolean;
  is_recommended: boolean;
}

function isoDate(d: Date) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export default function AdminDeliverySlots() {
  const toast = useToast();
  const tomorrow = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return isoDate(d);
  }, []);

  const [areas, setAreas] = useState<Area[]>([]);
  const [loading, setLoading] = useState(true);
  const [pincode, setPincode] = useState("");
  const [dateFrom, setDateFrom] = useState(tomorrow);
  const [dateTo, setDateTo] = useState(tomorrow);
  const [slots, setSlots] = useState<string[]>(["09:00-12:00"]);
  const [capacity, setCapacity] = useState(50);
  const [isRecommended, setIsRecommended] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<SlotRow[]>([]);

  useEffect(() => {
    adminApi
      .get<{ items: Area[] }>("/admin/delivery-slot-pins")
      .then(({ data }) => {
        // The endpoint already returns only PINs with an active locality.
        const active = data.items;
        setAreas(active);
        if (active.length) setPincode(active[0].pincode);
      })
      .catch((err: any) => toast.error(friendlyError(err, "Couldn't load delivery areas")))
      .finally(() => setLoading(false));
  }, []);

  const loadRows = async () => {
    if (!pincode) return;
    try {
      const { data } = await adminApi.get<{ items: SlotRow[] }>("/admin/delivery-slots", {
        params: { pincode, date_from: dateFrom, date_to: dateTo },
      });
      setRows(data.items);
    } catch (err: any) {
      toast.error(friendlyError(err, "Couldn't load slots"));
    }
  };

  useEffect(() => {
    loadRows();
  }, [pincode, dateFrom, dateTo]);

  const toggleSlot = (code: string) =>
    setSlots((prev) => (prev.includes(code) ? prev.filter((s) => s !== code) : [...prev, code]));

  const dateList = (): string[] => {
    const out: string[] = [];
    const cur = new Date(dateFrom + "T00:00:00");
    const end = new Date(dateTo + "T00:00:00");
    while (cur <= end && out.length < 61) {
      out.push(isoDate(cur));
      cur.setDate(cur.getDate() + 1);
    }
    return out;
  };

  const save = async () => {
    if (!pincode || slots.length === 0) {
      toast.error("Choose a PIN and at least one slot");
      return;
    }
    setSaving(true);
    try {
      const { data } = await adminApi.put<{ saved: number }>("/admin/delivery-slots", {
        pincodes: [pincode],
        dates: dateList(),
        slot_codes: slots,
        capacity,
        is_active: isActive,
        is_recommended: isRecommended,
      });
      toast.success(`Saved ${data.saved} slot${data.saved === 1 ? "" : "s"}`);
      await loadRows();
    } catch (err: any) {
      toast.error(friendlyError(err, "Couldn't save slots"));
    } finally {
      setSaving(false);
    }
  };

  type DeliverySettings = { accepting_orders: boolean; express_enabled: boolean; same_day_enabled: boolean; scheduled_enabled: boolean };
  const [settings, setSettings] = useState<DeliverySettings>({ accepting_orders: true, express_enabled: false, same_day_enabled: false, scheduled_enabled: true });
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  useEffect(() => {
    adminApi
      .get<DeliverySettings>("/admin/delivery-settings")
      .then(({ data }) => setSettings(data))
      .catch((err: any) => toast.error(friendlyError(err, "Couldn't load ordering settings")))
      .finally(() => setSettingsLoaded(true));
  }, []);
  const changeSetting = async (key: keyof DeliverySettings, value: boolean) => {
    const previous = settings;
    setSettings({ ...settings, [key]: value });
    try {
      const { data } = await adminApi.patch<DeliverySettings>("/admin/delivery-settings", { [key]: value });
      setSettings(data);
    } catch (err: any) {
      setSettings(previous);
      toast.error(friendlyError(err, "Couldn't update ordering settings"));
    }
  };
  const toggles: { key: keyof DeliverySettings; label: string; hint: string }[] = [
    { key: "accepting_orders", label: "Accepting orders", hint: "Turn off to pause checkout for all customers." },
    { key: "scheduled_enabled", label: "Scheduled delivery", hint: "Pay now; delivered fresh the next day at the earliest." },
    { key: "express_enabled", label: "Express (within 4 hours)", hint: "Off until you turn it on." },
    { key: "same_day_enabled", label: "Same-day slots", hint: "Off until you turn it on." },
  ];

  if (loading) return <BrandedLoader />;

  if (areas.length === 0) {
    return (
      <div className="rounded-card border border-border bg-white p-6 font-body text-sm text-gray-600">
        Add a locality first on the Delivery Areas page. Slots are set per PIN code.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-card border border-border bg-white p-4 space-y-3">
        <h2 className="font-display text-base font-bold text-ink">Ordering</h2>
        {!settingsLoaded && <p className="font-body text-sm text-gray-500">Loading…</p>}
        {toggles.map((t) => (
          <label key={t.key} className="flex items-start justify-between gap-4 font-body text-sm">
            <span>
              <span className="block font-semibold text-ink">{t.label}</span>
              <span className="block text-xs text-gray-500">{t.hint}</span>
            </span>
            <input
              type="checkbox"
              checked={settings[t.key]}
              disabled={!settingsLoaded}
              onChange={(e) => changeSetting(t.key, e.target.checked)}
              className="mt-1 h-4 w-4"
            />
          </label>
        ))}
      </div>

      <div>
        <h1 className="font-display text-2xl font-bold text-ink">Delivery slots</h1>
        <p className="mt-1 font-body text-sm text-gray-500">
          Slots run every day unless ordering is paused above. Capacity below is recorded but no longer blocks orders.
        </p>
      </div>

      <div className="rounded-card border border-border bg-white p-4 space-y-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="font-body text-sm">
            <span className="mb-1 block text-gray-600">PIN code</span>
            <select
              value={pincode}
              onChange={(e) => setPincode(e.target.value)}
              className="w-full rounded-lg border border-border px-3 py-2"
            >
              {areas.map((a) => (
                <option key={a.pincode} value={a.pincode}>
                  {a.pincode} · {a.area_name}
                </option>
              ))}
            </select>
          </label>
          <label className="font-body text-sm">
            <span className="mb-1 block text-gray-600">From</span>
            <input type="date" value={dateFrom} min={tomorrow} onChange={(e) => setDateFrom(e.target.value)} className="w-full rounded-lg border border-border px-3 py-2" />
          </label>
          <label className="font-body text-sm">
            <span className="mb-1 block text-gray-600">To</span>
            <input type="date" value={dateTo} min={dateFrom} onChange={(e) => setDateTo(e.target.value)} className="w-full rounded-lg border border-border px-3 py-2" />
          </label>
          <label className="font-body text-sm">
            <span className="mb-1 block text-gray-600">Orders per slot</span>
            <input type="number" min={0} max={1000} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} className="w-full rounded-lg border border-border px-3 py-2" />
          </label>
        </div>

        <div>
          <p className="mb-2 font-body text-sm text-gray-600">Slots to set</p>
          <div className="flex flex-wrap gap-2">
            {SLOTS.map((s) => (
              <button
                key={s.code}
                type="button"
                onClick={() => toggleSlot(s.code)}
                className={`rounded-full border px-3 py-1.5 font-body text-xs font-semibold ${
                  slots.includes(s.code) ? "border-brand-green bg-brand-green/10 text-brand-green" : "border-border text-gray-600"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 font-body text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} /> Open for booking
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={isRecommended} onChange={(e) => setIsRecommended(e.target.checked)} /> Mark as recommended
          </label>
          <button
            onClick={save}
            disabled={saving}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-brand-green px-4 py-2 font-semibold text-white disabled:opacity-60"
          >
            <Save size={14} /> Save slots
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center rounded-card border border-dashed border-border bg-white p-8 font-body text-sm text-gray-500">
          <Clock size={20} className="mb-2" />
          No slots set for this PIN and date range yet.
        </div>
      ) : (
        <div className="overflow-hidden rounded-card border border-border bg-white">
          <table className="w-full text-left font-body text-sm">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="px-4 py-2 font-semibold">Date</th>
                <th className="px-4 py-2 font-semibold">Slot</th>
                <th className="px-4 py-2 font-semibold">Booked / capacity</th>
                <th className="px-4 py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.delivery_date}-${r.slot_code}`} className="border-t border-border">
                  <td className="px-4 py-2 text-ink">{r.delivery_date}</td>
                  <td className="px-4 py-2 text-ink">{SLOTS.find((s) => s.code === r.slot_code)?.label ?? r.slot_code}</td>
                  <td className="px-4 py-2 text-ink">{r.reserved_orders} / {r.capacity}</td>
                  <td className="px-4 py-2">
                    <span className={r.is_active ? "text-brand-green" : "text-gray-500"}>{r.is_active ? "Open" : "Closed"}</span>
                    {r.is_recommended && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Recommended</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
