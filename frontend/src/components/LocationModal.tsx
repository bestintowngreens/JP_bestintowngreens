import { useState, useEffect } from "react";
import { MapPin, Crosshair, X, Loader2, AlertCircle } from "lucide-react";
import { DeliveryLocation, useLocation } from "../context/LocationContext";
import { lookupPincodeDetails } from "../lib/indiaLocations";
import { hasServiceAreaConfiguration, isServiceablePincode, loadServiceablePincodes } from "../lib/serviceability";

interface LocationModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function LocationModal({ isOpen, onClose }: LocationModalProps) {
  const { location, setLocation } = useLocation();
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [lookingUpPincode, setLookingUpPincode] = useState(false);
  const [pincodeLookupFailed, setPincodeLookupFailed] = useState(false);
  const [serviceabilityError, setServiceabilityError] = useState<string | null>(null);
  const [form, setForm] = useState({
    city: "",
    state: "",
    pincode: "",
    lat: null as number | null,
    lng: null as number | null,
  });

  // Populate form when modal opens
  useEffect(() => {
    if (isOpen && location) {
      setForm({
        city: location.city,
        state: location.state,
        pincode: location.pincode,
        lat: location.lat ?? null,
        lng: location.lng ?? null,
      });
    } else if (isOpen && !location) {
      setForm({ city: "", state: "", pincode: "", lat: null, lng: null });
    }
    setDetectError(null);
    setDetecting(false);
  }, [isOpen, location]);

  // Escape to close + body scroll lock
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

  const detectLocation = () => {
    setDetecting(true);
    setDetectError(null);

    if (!navigator.geolocation) {
      setDetectError("Geolocation is not supported by your browser.");
      setDetecting(false);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords;
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&zoom=18&addressdetails=1`
          );
          const data = await res.json();
          const addr = data.address || {};

          setForm({
            city: addr.city || addr.town || addr.village || "",
            state: addr.state || "",
            pincode: addr.postcode || "",
            lat: latitude,
            lng: longitude,
          });
        } catch {
          setDetectError("Could not determine your address from location. Please enter manually.");
        }
        setDetecting(false);
      },
      (err) => {
        setDetectError(
          err.code === 1
            ? "Location permission denied. Please enable location access in your browser settings or enter your address manually."
            : "Unable to detect location. Please enter your address manually."
        );
        setDetecting(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  // Live lookup as the person types a PIN code — same India Post API
  // LocationFields uses on Account/Checkout, so typing a pincode here
  // (rather than tapping "Use my current location") also auto-fills
  // city and state, without waiting for GPS permission.
  const handlePincodeChange = async (raw: string) => {
    const pincode = raw.replace(/\D/g, "").slice(0, 6);
    setForm((f) => ({ ...f, pincode }));
    setPincodeLookupFailed(false);

    if (pincode.length !== 6) return;

    setLookingUpPincode(true);
    const result = await lookupPincodeDetails(pincode);
    setLookingUpPincode(false);

    if (result) {
      setForm((f) => ({ ...f, city: result.city || f.city, state: result.state }));
    } else {
      setPincodeLookupFailed(true); // never block — manual entry still works
    }
  };

  const handleSave = async () => {
    const city = form.city.trim();
    const state = form.state.trim();
    const pincode = form.pincode.trim();
    if (!city || !state || !/^\d{6}$/.test(pincode)) return;
    await loadServiceablePincodes();
    if (!hasServiceAreaConfiguration()) {
      setServiceabilityError("Delivery PIN codes are being configured. Please check back soon.");
      return;
    }
    if (!isServiceablePincode(pincode)) {
      setServiceabilityError("Sorry, we don't deliver to this PIN code yet.");
      return;
    }
    setServiceabilityError(null);

    setLocation({
      city,
      state,
      pincode,
      display: `${city}, ${pincode}`,
      lat: form.lat ?? undefined,
      lng: form.lng ?? undefined,
    });
    onClose();
  };

  const handleClear = () => {
    setLocation(null);
    setForm({ city: "", state: "", pincode: "", lat: null, lng: null });
    setServiceabilityError(null);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        {/* Header */}
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-ink">Select Delivery Location</h2>
          <button
            onClick={onClose}
            className="rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        {/* Current location */}
        {location && (
          <div className="mb-4 rounded-xl border border-pink/20 bg-pink/5 p-3">
            <div className="flex items-start gap-2">
              <MapPin size={16} className="mt-0.5 shrink-0 text-pink" />
              <div className="min-w-0 flex-1">
                <p className="font-body text-sm font-semibold text-ink">Currently delivering to</p>
                <p className="font-body text-xs text-muted">{location.display}</p>
              </div>
              <button
                onClick={handleClear}
                className="shrink-0 font-body text-[11px] text-pink hover:underline"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {/* Auto-detect */}
        <div className="mb-4">
          <button
            type="button"
            onClick={detectLocation}
            disabled={detecting}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white py-3 font-body text-sm font-semibold text-ink hover:bg-panel disabled:opacity-50"
          >
            {detecting ? (
              <>
                <Loader2 size={16} className="animate-spin text-pink" />
                Detecting location...
              </>
            ) : (
              <>
                <Crosshair size={16} className="text-pink" />
                Use my current location
              </>
            )}
          </button>
          {detectError && (
            <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-red-50 p-2">
              <AlertCircle size={14} className="mt-0.5 shrink-0 text-pink" />
              <p className="font-body text-xs text-pink">{detectError}</p>
            </div>
          )}
        </div>

        <div className="mb-4 flex items-center gap-3">
          <div className="h-px flex-1 bg-border" />
          <span className="font-body text-[11px] text-muted">OR ENTER MANUALLY</span>
          <div className="h-px flex-1 bg-border" />
        </div>

        {/* Manual form */}
        <div className="space-y-3">
          <div>
            <label className="mb-1 block font-body text-xs font-medium text-gray-700">PIN code</label>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="6-digit PIN"
                value={form.pincode}
                onChange={(e) => handlePincodeChange(e.target.value)}
                className="w-full rounded-lg border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
              />
              {lookingUpPincode && (
                <Loader2 size={14} className="absolute right-2 top-1/2 -translate-y-1/2 animate-spin text-gray-400" />
              )}
            </div>
            {pincodeLookupFailed && (
              <p className="mt-1 font-body text-[10px] text-amber-600">
                Couldn't auto-detect city/state from that PIN — please fill them in below.
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-body text-xs font-medium text-gray-700">City</label>
              <input
                type="text"
                placeholder="City"
                value={form.city}
                onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                className="w-full rounded-lg border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
              />
            </div>
            <div>
              <label className="mb-1 block font-body text-xs font-medium text-gray-700">State</label>
              <input
                type="text"
                placeholder="State"
                value={form.state}
                onChange={(e) => setForm((f) => ({ ...f, state: e.target.value }))}
                className="w-full rounded-lg border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
              />
            </div>
          </div>
        </div>

        {serviceabilityError && (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-700">
            {serviceabilityError}
          </p>
        )}

        {/* Actions */}
        <div className="mt-6 flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-full border border-border py-2.5 font-body text-sm font-semibold text-gray-600 hover:bg-panel"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!form.city.trim() || !form.state.trim() || !/^\d{6}$/.test(form.pincode)}
            className="flex-1 rounded-full bg-pink py-2.5 font-body text-sm font-bold text-white hover:bg-pink/90 disabled:opacity-50"
          >
            Save Location
          </button>
        </div>
      </div>
    </div>
  );
}