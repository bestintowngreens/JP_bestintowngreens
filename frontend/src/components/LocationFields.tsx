import { useState } from "react";
import { Loader2 } from "lucide-react";
import { COUNTRIES, INDIA_STATES, lookupPincodeDetails } from "../lib/indiaLocations";

interface LocationValues {
  country: string;
  state: string;
  district: string;
  pincode: string;
}

interface LocationFieldsProps {
  values: LocationValues;
  onChange: (patch: Partial<LocationValues>) => void;
  /** Called with a suggested city name when a pincode lookup succeeds —
   * the parent decides whether to apply it (typically only if its own
   * city field is currently empty, so this never overwrites something
   * the person already typed). */
  onCityAutoFill?: (city: string) => void;
  /** "rounded" (default) matches the pink-accented address-form styling
   * used in LocationModal. "square" matches Account/Checkout's older
   * address-form styling (square borders, ink focus border). */
  variant?: "rounded" | "square";
}

/**
 * Country + State + District + Pincode, shared between Account.tsx and
 * Checkout.tsx's address forms. District auto-fills from the pincode via
 * India Post's public API rather than a hardcoded 750+ entry list —
 * district boundaries get reorganized periodically in India, so a
 * static list would quietly go stale with no way to notice. Always
 * stays manually editable in case the lookup fails or is imprecise.
 */
export default function LocationFields({
  values,
  onChange,
  onCityAutoFill,
  variant = "rounded",
}: LocationFieldsProps) {
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupFailed, setLookupFailed] = useState(false);

  const handlePincodeChange = async (raw: string) => {
    const pincode = raw.replace(/\D/g, "").slice(0, 6);
    onChange({ pincode });
    setLookupFailed(false);

    if (pincode.length !== 6) return;

    setLookingUp(true);
    const result = await lookupPincodeDetails(pincode);
    setLookingUp(false);

    if (result) {
      onChange({ district: result.district, state: result.state });
      if (result.city) onCityAutoFill?.(result.city);
    } else {
      setLookupFailed(true); // never block — just let them fill district/state manually
    }
  };

  const isRounded = variant === "rounded";
  const fieldClass = isRounded
    ? "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
    : "w-full border border-border bg-white px-3 py-2 font-body text-sm text-ink outline-none focus:border-ink";
  const labelClass = isRounded
    ? "mb-1 block font-body text-[11px] font-medium text-gray-700"
    : "mb-1 block font-body text-[11px] font-medium text-ink/70";

  return (
    <div className="space-y-3">
      <div>
        <label className={labelClass}>Country *</label>
        <select
          value={values.country || "India"}
          onChange={(e) => onChange({ country: e.target.value })}
          className={fieldClass}
        >
          {COUNTRIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        {COUNTRIES.length === 1 && (
          <p className="mt-1 font-body text-[10px] text-gray-400">Delivery is available only in selected PIN codes.</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className={labelClass}>Pincode *</label>
          <div className="relative">
            <input
              required
              type="text"
              inputMode="numeric"
              maxLength={6}
              placeholder="PIN"
              value={values.pincode}
              onChange={(e) => handlePincodeChange(e.target.value)}
              className={fieldClass}
            />
            {lookingUp && (
              <Loader2 size={14} className="absolute right-2 top-1/2 -translate-y-1/2 animate-spin text-gray-400" />
            )}
          </div>
        </div>

        <div>
          <label className={labelClass}>State *</label>
          <select
            required
            value={values.state}
            onChange={(e) => onChange({ state: e.target.value })}
            className={fieldClass}
          >
            <option value="" disabled>
              Select
            </option>
            {INDIA_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className={labelClass}>District *</label>
          <input
            required
            placeholder="District"
            value={values.district}
            onChange={(e) => onChange({ district: e.target.value })}
            className={fieldClass}
          />
        </div>
      </div>

      {lookupFailed && (
        <p className="font-body text-[10px] text-amber-600">
          Couldn't auto-detect your district from that pincode — please fill in State and District manually.
        </p>
      )}
    </div>
  );
}
