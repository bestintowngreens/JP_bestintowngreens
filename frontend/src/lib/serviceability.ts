import { supabase } from "./supabaseClient";

// Active delivery PIN codes come from the serviceable_pincodes table in the
// database (via list_serviceable_pincodes). Load them once with
// loadServiceablePincodes() before checking a PIN.
let cache: string[] | null = null;
let inFlight: Promise<string[]> | null = null;

export function loadServiceablePincodes(): Promise<string[]> {
  if (cache) return Promise.resolve(cache);
  if (inFlight) return inFlight;
  const request: Promise<string[]> = Promise.resolve(supabase.rpc("list_serviceable_pincodes"))
    .then(({ data, error }) => {
      if (error) throw error;
      cache = ((data as string[] | null) ?? []).map((p) => String(p).trim());
      return cache;
    })
    .catch(() => {
      cache = [];
      return cache;
    })
    .finally(() => {
      inFlight = null;
    });
  inFlight = request;
  return request;
}

export function isServiceablePincode(pincode: string): boolean {
  return (cache ?? []).includes((pincode || "").trim());
}

export function hasServiceAreaConfiguration(): boolean {
  return (cache ?? []).length > 0;
}

export function getServiceablePincodes(): string[] {
  return [...(cache ?? [])];
}
