export interface AddressFields {
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
  district: string;
  landmark: string;
}

// Free OpenStreetMap lookup (Nominatim). Use it lightly: one call per user action.
export async function reverseGeocode(lat: number, lng: number): Promise<AddressFields> {
  const res = await fetch(
    `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
    { headers: { Accept: "application/json" } }
  );
  if (!res.ok) throw new Error("Address lookup is unavailable right now.");
  const data = await res.json();
  const addr = data.address || {};

  const house = addr.house_number || addr.house_name || "";
  const road = addr.road || addr.street || addr.suburb || addr.neighbourhood || "";
  return {
    line1: [house, road].filter(Boolean).join(", ") || road || "",
    line2: addr.suburb && addr.road ? addr.suburb : "",
    city: addr.city || addr.town || addr.village || addr.county || "",
    state: addr.state || addr.state_district || "",
    pincode: addr.postcode || "",
    district: addr.state_district || addr.county || "",
    landmark: addr.landuse || addr.amenity || "",
  };
}
