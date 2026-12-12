// Shared location data/logic for address forms (Account.tsx and
// Checkout.tsx both use this — kept in one place so the state list and
// pincode-lookup logic can't drift between the two forms the way
// duplicated logic has caused real bugs elsewhere in this app before).

// The store serves selected PIN codes in India only (see /shipping policy) — this
// is deliberately just India rather than a full 190+ country picker,
// since offering countries we can't actually deliver to would create a
// broken checkout experience, not a more "complete" one. Structured as
// a list so adding a country later is a one-line change, not a rewrite.
export const COUNTRIES = ["India"];

// Official list: 28 states + 8 union territories.
export const INDIA_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
  "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka",
  "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya",
  "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim",
  "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands", "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir",
  "Ladakh", "Lakshadweep", "Puducherry",
];

export interface PincodeLookupResult {
  district: string;
  state: string;
  city: string; // suggested city/town name (post office name) — not always exact, editable by the user
}

/**
 * Looks up District/State/City for a 6-digit Indian pincode using India
 * Post's own public API — the same authoritative source Myntra/Flipkart/
 * Amazon effectively rely on, rather than a hardcoded district list that
 * would quietly go stale as India periodically reorganizes districts.
 *
 * Returns null on any failure (invalid pincode, network error, API
 * down) — callers must treat this as "couldn't auto-fill, let the
 * person type it manually" and never block form submission on it.
 */
export async function lookupPincodeDetails(pincode: string): Promise<PincodeLookupResult | null> {
  if (!/^\d{6}$/.test(pincode)) return null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const res = await fetch(`https://api.postalpincode.in/pincode/${pincode}`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) return null;
    const data = await res.json();

    const postOffice = data?.[0]?.PostOffice?.[0];
    if (!postOffice) return null;

    return {
      district: postOffice.District || "",
      state: postOffice.State || "",
      city: postOffice.Name || "",
    };
  } catch {
    return null; // network error, timeout, or malformed response — degrade gracefully
  }
}
