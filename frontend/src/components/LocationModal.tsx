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

interface Candidate extends Locality {
  lat: number;
  lng: number;
  km: string;
}

interface LocateResponse {
  serviceable: boolean;
  nearest: Array<{ label: string; pincode: string; city: string; lat: number; lng: number; distance_m: number }>;
  distance_to_area_m: number;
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
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [pendingCoords, setPendingCoords] = useState<{ lat: number; lng: number } | null>(null);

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

  // Location picker: GPS must fall inside a delivery service area (including its
  // 3 km margin). Inside: a clear PIN we serve is used; otherwise the customer
  // picks from the nearest localities. Outside: the request is rejected.
  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setDetectError("Location isn't available on this device. Search for your area instead.");
      return;
    }
    setDetecting(true);
    setDetectError(null);
    setCandidates([]);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        try {
          const { data } = await api.post<LocateResponse>("/delivery-areas/locate", {
            lat: latitude,
            lng: longitude,
          });
          if (!data.serviceable) {
            const km = data.distance_to_area_m ? (data.distance_to_area_m / 1000).toFixed(1) : null;
            setDetectError(
              km
                ? `We don't deliver here yet. You're about ${km} km beyond our delivery area.`
                : "We don't deliver here yet. Search for your area below."
            );
            return;
          }

          const coords = { lat: latitude, lng: longitude };
          let postcode = "";
          try {
            const res = await fetch(
              `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&zoom=18&addressdetails=1`,
              { headers: { Accept: "application/json" } }
            );
            const json = await res.json();
            postcode = String(json?.address?.postcode || "").replace(/\s/g, "");
          } catch {
            postcode = "";
          }

          const pinMatch = localities.find((l) => l.pincode === postcode);
          if (pinMatch) {
            await choose(pinMatch, coords);
            return;
          }

          const near: Candidate[] = data.nearest.map((n) => ({
            label: n.label,
            pincode: n.pincode,
            city: n.city,
            lat: n.lat,
            lng: n.lng,
            km: (n.distance_m / 1000).toFixed(1),
          }));
          setPendingCoords(coords);
          setCandidates(near);
          setDetectError(
            near.length
              ? "We couldn't read your PIN code. Pick your area below."
              : "Couldn't match your location to an area. Search for it below."
          );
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
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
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
          {candidates.length > 0 && (
            <div className="rounded-lg border border-border p-2">
              <p className="mb-1 font-body text-xs font-semibold text-ink">Which area are you in?</p>
              {candidates.map((c) => (
                <button
                  key={`${c.pincode}-${c.label}`}
                  type="button"
                  onClick={() => choose(c, pendingCoords ?? undefined)}
                  className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left font-body text-sm hover:bg-panel"
                >
                  <span>
                    {c.label}, {c.city} <span className="text-xs text-muted">· {c.pincode}</span>
                  </span>
                  <span className="text-xs text-muted">{c.km} km</span>
                </button>
              ))}
            </div>
          )}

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
