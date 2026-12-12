import { useEffect, useMemo, useState } from "react";
import { Crosshair, Loader2, MapPin, Search, X } from "lucide-react";
import { DeliveryLocation, useLocation } from "../context/LocationContext";
import { api } from "../lib/api";

interface LocationModalProps {
  isOpen: boolean;
  onClose: () => void;
}

// One row per locality. The admin Delivery Areas page stores several localities
// under one PIN code as "A, B, C", so they're split here into separate choices.
interface Locality {
  label: string;
  pincode: string;
  city: string;
}

interface DeliveryAreaRow {
  pincode: string;
  area_name: string;
  city: string;
}

const STATE = "Tamil Nadu";

export default function LocationModal({ isOpen, onClose }: LocationModalProps) {
  const { setLocation } = useLocation();
  const [localities, setLocalities] = useState<Locality[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);

  // Load the delivery areas when the modal opens.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    api
      .get<{ items: DeliveryAreaRow[] }>("/delivery-areas")
      .then(({ data }) => {
        if (cancelled) return;
        const seen = new Set<string>();
        const list: Locality[] = [];
        for (const row of data.items) {
          for (const raw of row.area_name.split(/[,/]/)) {
            const label = raw.trim();
            const key = `${row.pincode}-${label.toLowerCase()}`;
            if (!label || seen.has(key)) continue;
            seen.add(key);
            list.push({ label, pincode: row.pincode, city: row.city });
          }
        }
        setLocalities(list);
      })
      .catch(() => {
        if (!cancelled) setLoadError("Couldn't load delivery areas. Check your connection and try again.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Escape closes; lock background scroll while open.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setQuery("");
      setDetectError(null);
    }
  }, [isOpen]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return localities.slice(0, 40);
    return localities
      .filter((l) => l.label.toLowerCase().includes(q) || l.pincode.startsWith(q) || l.city.toLowerCase().includes(q))
      .slice(0, 40);
  }, [localities, query]);

  const choose = async (l: Locality, coords?: { lat: number; lng: number }) => {
    const loc: DeliveryLocation = {
      city: l.city,
      state: STATE,
      pincode: l.pincode,
      display: `${l.label}, ${l.city}`,
      lat: coords?.lat,
      lng: coords?.lng,
    };
    await setLocation(loc);
    onClose();
  };

  // Uses the phone's location, reads its PIN code, and accepts it only if we deliver there.
  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setDetectError("Location isn't available on this device. Search for your area instead.");
      return;
    }
    setDetecting(true);
    setDetectError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&zoom=18&addressdetails=1`,
            { headers: { Accept: "application/json" } }
          );
          const json = await res.json();
          const postcode = String(json?.address?.postcode || "").replace(/\s/g, "");
          const match = localities.find((l) => l.pincode === postcode);
          if (match) {
            await choose(match, { lat: latitude, lng: longitude });
          } else {
            setDetectError(
              postcode
                ? `We don't deliver to PIN ${postcode} yet. Search for your area below.`
                : "We couldn't read your PIN code. Search for your area below."
            );
          }
        } catch {
          setDetectError("Couldn't detect your area. Search for it below.");
        } finally {
          setDetecting(false);
        }
      },
      () => {
        setDetecting(false);
        setDetectError("Location permission was denied. Search for your area below.");
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose delivery location"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-md flex-col rounded-t-2xl bg-white sm:rounded-card"
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="font-display text-lg font-bold text-ink">Choose delivery location</h2>
          <button onClick={onClose} aria-label="Close" className="p-1 text-gray-400">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto px-5 py-4">
          <button
            onClick={useCurrentLocation}
            disabled={detecting || loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-brand-green px-4 py-3 font-body text-sm font-semibold text-brand-green disabled:opacity-60"
          >
            {detecting ? <Loader2 size={16} className="animate-spin" /> : <Crosshair size={16} />}
            {detecting ? "Finding your area…" : "Use my current location"}
          </button>
          {detectError && <p className="font-body text-xs text-red-600">{detectError}</p>}

          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your area or PIN code"
              autoFocus
              className="w-full rounded-lg border border-border py-3 pl-9 pr-3 font-body text-sm text-ink"
            />
          </div>

          {loading && (
            <div className="flex items-center justify-center gap-2 py-6 font-body text-sm text-gray-500">
              <Loader2 size={16} className="animate-spin" /> Loading areas…
            </div>
          )}

          {loadError && <p className="font-body text-sm text-red-600">{loadError}</p>}

          {!loading && !loadError && localities.length === 0 && (
            <p className="py-6 text-center font-body text-sm text-gray-500">
              Delivery areas are being set up. Please check back soon.
            </p>
          )}

          {!loading && localities.length > 0 && matches.length === 0 && (
            <p className="py-6 text-center font-body text-sm text-gray-500">
              We don't deliver to "{query}" yet.
            </p>
          )}

          <ul className="divide-y divide-border">
            {matches.map((l) => (
              <li key={`${l.pincode}-${l.label}`}>
                <button
                  onClick={() => choose(l)}
                  className="flex w-full items-start gap-3 py-3 text-left hover:bg-gray-50"
                >
                  <MapPin size={16} className="mt-0.5 shrink-0 text-brand-green" />
                  <span className="min-w-0">
                    <span className="block font-body text-sm font-semibold text-ink">{l.label}</span>
                    <span className="block font-body text-xs text-gray-500">
                      {l.city} · {l.pincode}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
