import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import {
  COUNTRY_DATA_INDIA_FIRST,
  DEFAULT_COUNTRY,
  getCountryByDial,
  flagEmoji,
  CountryInfo,
} from "../lib/countries";

interface PhoneInputProps {
  /** Full stored value, e.g. "+91 9876543210". A bare "9876543210" (every
   * phone number saved before this component existed) is treated as
   * India/+91 automatically — see splitPhone. */
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  placeholder?: string;
  /** "rounded" matches LocationFields' address-form styling
   * (rounded-lg, pink focus ring). "square" matches Account/Checkout's
   * older address-form styling (square borders, ink focus border).
   * Pick whichever the surrounding form already uses. */
  variant?: "rounded" | "square";
}

/** Splits a stored phone value into {dial, number}. Matches the longest
 * known dial code first so e.g. "+1684..." isn't mistaken for "+1". */
/** True if the value is missing an actual number (just "+91" with
 * nothing after it, or empty) — for manual validation on pages that
 * don't submit through a native <form> (native `required` only fires
 * there). Use this instead of a plain truthiness check on the stored
 * value, since PhoneInput always keeps the dial code populated. */
export function isPhoneIncomplete(value: string): boolean {
  return splitPhone(value).number.trim().length === 0;
}

function splitPhone(value: string): { dial: string; number: string } {
  const trimmed = (value || "").trim();
  if (trimmed.startsWith("+")) {
    const candidates = COUNTRY_DATA_INDIA_FIRST
      .map((c) => c.dial)
      .filter((d) => trimmed.startsWith(d))
      .sort((a, b) => b.length - a.length);
    const dial = candidates[0] || DEFAULT_COUNTRY.dial;
    return { dial, number: trimmed.slice(dial.length).trim() };
  }
  return { dial: DEFAULT_COUNTRY.dial, number: trimmed };
}

export default function PhoneInput({
  value,
  onChange,
  required,
  placeholder,
  variant = "rounded",
}: PhoneInputProps) {
  const { dial, number } = useMemo(() => splitPhone(value), [value]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);

  // Default new/empty fields to India +91 without waiting for a keystroke.
  useEffect(() => {
    if (!value) onChange(DEFAULT_COUNTRY.dial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const current = getCountryByDial(dial) || DEFAULT_COUNTRY;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COUNTRY_DATA_INDIA_FIRST;
    return COUNTRY_DATA_INDIA_FIRST.filter(
      (c) => c.name.toLowerCase().includes(q) || c.dial.includes(q) || c.iso2.toLowerCase() === q
    );
  }, [query]);

  const selectCountry = (c: CountryInfo) => {
    onChange(`${c.dial} ${number}`.trim());
    setOpen(false);
    setQuery("");
  };

  const handleNumberChange = (raw: string) => {
    const digitsOnly = raw.replace(/\D/g, "").slice(0, 15);
    onChange(`${dial} ${digitsOnly}`.trim());
  };

  const isRounded = variant === "rounded";
  const buttonClass = isRounded
    ? "flex shrink-0 items-center gap-1 rounded-l-lg border border-r-0 border-gray-200 bg-gray-50 px-2.5 font-body text-sm text-ink outline-none"
    : "flex shrink-0 items-center gap-1 border border-r-0 border-border bg-panel px-2.5 font-body text-sm text-ink outline-none";
  const inputClass = isRounded
    ? "w-full min-w-0 rounded-r-lg border border-gray-200 px-3 py-2 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
    : "w-full min-w-0 border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:border-ink";

  return (
    <div ref={wrapRef} className="relative flex">
      <button type="button" onClick={() => setOpen((o) => !o)} className={buttonClass}>
        <span>{flagEmoji(current.iso2)}</span>
        <span>{current.dial}</span>
        <ChevronDown size={12} className="text-gray-400" />
      </button>
      <input
        required={required}
        type="tel"
        inputMode="numeric"
        placeholder={placeholder || "10-digit mobile number"}
        value={number}
        onChange={(e) => handleNumberChange(e.target.value)}
        className={inputClass}
      />

      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 max-h-64 w-72 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
          <div className="flex items-center gap-1.5 border-b border-gray-100 px-2 py-1.5">
            <Search size={13} className="shrink-0 text-gray-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search country or code"
              className="w-full font-body text-xs text-ink outline-none"
            />
          </div>
          <ul className="max-h-56 overflow-y-auto py-1">
            {filtered.map((c) => (
              <li key={c.iso2}>
                <button
                  type="button"
                  onClick={() => selectCountry(c)}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left font-body text-xs hover:bg-panel ${
                    c.iso2 === current.iso2 ? "bg-pink/5 font-semibold text-pink" : "text-ink"
                  }`}
                >
                  <span>{flagEmoji(c.iso2)}</span>
                  <span className="flex-1 truncate">{c.name}</span>
                  <span className="shrink-0 text-gray-400">{c.dial}</span>
                </button>
              </li>
            ))}
            {filtered.length === 0 && (
              <li className="px-3 py-2 font-body text-xs text-gray-400">No matches</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
