export interface AddressFields {
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
  district: string;
  landmark: string;
}

// Address lookup through our backend (Ola Maps; the key stays on the server).
export async function reverseGeocode(lat: number, lng: number): Promise<AddressFields> {
  const { api } = await import("./api");
  const { data } = await api.get<{ pincode: string; city: string; state: string; district: string; label: string }>(
    "/delivery-areas/geo/reverse",
    { params: { lat, lng } }
  );
  return {
    line1: data.label.split(",")[0]?.trim() || "",
    line2: "",
    city: data.city || "",
    state: data.state || "",
    pincode: data.pincode || "",
    district: data.district || "",
    landmark: "",
  };
}
