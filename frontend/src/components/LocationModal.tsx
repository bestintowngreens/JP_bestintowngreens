import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { Loader2, Navigation, X } from "lucide-react";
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
      setMessage("Your browser can't share location. Drag the pin on the map to your door, then confirm.");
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
        setMessage("We couldn't get your location. Allow location access, or drag the pin on the map.");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 md:items-center md:p-4">
      <div className="flex h-[90vh] max-h-[95vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white md:h-auto md:rounded-2xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="font-display text-base font-bold text-ink">Choose delivery location</h2>
          <button onClick={onClose} aria-label="Close" className="p-1 text-gray-400">
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <button
            type="button"
            onClick={useCurrentLocation}
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-brand-green py-2.5 font-body text-sm font-semibold text-brand-green disabled:opacity-60"
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Navigation size={16} />}
            Use my current location
          </button>

          <div ref={mapRef} className="h-56 w-full overflow-hidden rounded-lg md:h-72" />

          {message && <p className="font-body text-sm text-gray-600">{message}</p>}
        </div>

        <div className="shrink-0 border-t border-border bg-white p-4">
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
