/**
 * Service area is intentionally allow-listed. Set VITE_SERVICEABLE_PINCODES
 * to comma-separated PIN codes before launch; an empty list fails closed.
 */
const serviceablePincodes = (import.meta.env.VITE_SERVICEABLE_PINCODES || "")
  .split(",")
  .map((value: string) => value.trim())
  .filter((value: string) => /^\\d{6}$/.test(value));

export function isServiceablePincode(pincode: string): boolean {
  return serviceablePincodes.includes((pincode || "").trim());
}

export function hasServiceAreaConfiguration(): boolean {
  return serviceablePincodes.length > 0;
}

export function getServiceablePincodes(): string[] {
  return [...serviceablePincodes];
}
