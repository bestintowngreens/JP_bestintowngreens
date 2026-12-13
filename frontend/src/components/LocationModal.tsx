import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { Loader2, Navigation, Search, X } from "lucide-react";
import { api } from "../lib/api";
import { friendlyError } from "../lib/errorMessage";
import { COIMBATORE_CENTRE, createMap, pinIcon } from "../lib/leafletMap";
import { useLocation } from "../context/LocationContext";

interface LocationModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface Point {
  lat: number;
  lng: number;
}

interface PlaceResult {
  label: string;
  lat: number;
  lng: number;
}

interface Address {
  label: string;
  pincode: string;
  city: string;
  state: string;
}

// Only the point decides delivery. The customer never sees which localities we serve.
const NOT_DELIVERED = "We don't deliver to this location yet.";

export default function LocationModal({ isOpen, onClose }: LocationModalProps) {
  const { setLocation } = useLocation();
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInst = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const pointRef = useRef<Point>(COIMBATORE_CENTRE);

  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<PlaceResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Map is created each time the modal opens.
  useEffect(() => {
    if (!isOpen || !mapRef.current) return;
    const map = createMap(mapRef.current, COIMBATORE_CENTRE, 13);
    mapInst.current = map;
    const marker = L.marker([COIMBATORE_CENTRE.lat, COIMBATORE_CENTRE.lng], {
      icon: pinIcon(),
      draggable: true,
    }).addTo(map);
    markerRef.current = marker;
    marker.on("dragend", () => {
      const p = marker.getLatLng();
      pointRef.current = { lat: p.lat, lng: p.lng };
    });
    map.on("click", (e: L.LeafletMouseEvent) => {
      marker.setLatLng(e.latlng);
      pointRef.current = { lat: e.latlng.lat, lng: e.latlng.lng };
    });
    return () => {
      markerRef.current = null;
      mapInst.current = null;
      map.remove();
    };
  }, [isOpen]);

  // Move the pin and the map to a point.
  const movePin = (p: Point, zoom = 17) => {
    pointRef.current = p;
    markerRef.current?.setLatLng([p.lat, p.lng]);
    mapInst.current?.flyTo([p.lat, p.lng], zoom);
  };

  // The only check: is this point inside the delivery area? If yes, save it.
  const acceptPoint = async (p: Point) => {
    setMessage(null);
    setBusy(true);
    try {
      const { data: check } = await api.post<{ serviceable: boolean }>("/delivery-areas/check", {
        lat: p.lat,
        lng: p.lng,
      });
      if (!check.serviceable) {
        setMessage(NOT_DELIVERED);
        return;
      }
      let address: Address = { label: "", pincode: "", city: "Coimbatore", state: "Tamil Nadu" };
      try {
        const { data } = await api.get<Address>("/delivery-areas/geo/reverse", {
          params: { lat: p.lat, lng: p.lng },
        });
        address = {
          label: data.label || "",
          pincode: data.pincode || "",
          city: data.city || "Coimbatore",
          state: data.state || "Tamil Nadu",
        };
      } catch {
        // Address text is optional. The point itself is already checked.
      }
      await setLocation({
        city: address.city,
        state: address.state,
        pincode: address.pincode,
        display: address.label || "Selected location",
        lat: p.lat,
        lng: p.lng,
      });
      onClose();
    } catch (err) {
      setMessage(friendlyError(err, "Couldn't check that location. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  // GPS: read the device location, then check that point the same way.
  const useCurrentLocation = () => {
    setMessage(null);
    if (!navigator.geolocation) {
      setMessage("Your browser can't share location. Search for your area or pick a spot on the map.");
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        movePin(p);
        acceptPoint(p);
      },
      () => {
        setBusy(false);
        setMessage("We couldn't get your location. Allow location access, or search for your area.");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  // Search: moves the map and pin. The customer still confirms the spot.
  const search = async () => {
    const q = query.trim();
    setMessage(null);
    setPlaces([]);
    if (q.length < 3) {
      setMessage("Type at least 3 letters of your area.");
      return;
    }
    setSearching(true);
    try {
      const { data } = await api.get<{ items: PlaceResult[] }>("/delivery-areas/geo/search", { params: { q } });
      if (!data.items.length) setMessage("No place found. Try a nearby landmark or drop the pin on the map.");
      setPlaces(data.items);
    } catch (err) {
      setMessage(friendlyError(err, "Search failed. Please try again."));
    } finally {
      setSearching(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 md:items-center md:p-4">
      <div className="flex max-h-[95vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white md:rounded-2xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="font-display text-base font-bold text-ink">Choose delivery location</h2>
          <button onClick={onClose} aria-label="Close" className="p-1 text-gray-400">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-3 p-4">
          <button
            type="button"
            onClick={useCurrentLocation}
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-brand-green py-2.5 font-body text-sm font-semibold text-brand-green disabled:opacity-60"
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Navigation size={16} />}
            Use my current location
          </button>

          <div className="flex gap-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && search()}
              placeholder="Search your area"
              className="flex-1 rounded-lg border border-border px-3 py-2 font-body text-sm outline-none focus:ring-2 focus:ring-pink/20"
            />
            <button
              type="button"
              onClick={search}
              disabled={searching}
              className="flex items-center gap-1 rounded-lg bg-brand-green px-3 py-2 font-body text-sm font-semibold text-white disabled:opacity-60"
            >
              <Search size={15} /> {searching ? "…" : "Find"}
            </button>
          </div>

          {places.length > 0 && (
            <div className="divide-y divide-border rounded-lg border border-border">
              {places.map((p, i) => (
                <button
                  key={`${p.label}-${i}`}
                  type="button"
                  onClick={() => {
                    movePin({ lat: p.lat, lng: p.lng });
                    setPlaces([]);
                    setMessage("Drag the pin to your door, then confirm.");
                  }}
                  className="block w-full px-3 py-2 text-left font-body text-sm text-ink hover:bg-panel"
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}

          <div ref={mapRef} className="h-64 w-full overflow-hidden rounded-lg" />

          {message && <p className="font-body text-sm text-gray-600">{message}</p>}
        </div>

        <div className="border-t border-border p-4">
          <button
            type="button"
            onClick={() => acceptPoint(pointRef.current)}
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-green py-3 font-body text-sm font-semibold text-white disabled:opacity-60"
          >
            {busy && <Loader2 size={16} className="animate-spin" />}
            Confirm this location
          </button>
        </div>
      </div>
    </div>
  );
}
