import { useEffect, useRef } from "react";
import L from "leaflet";
import { createMap, pinIcon } from "../lib/leafletMap";

interface SavedAddressMapProps {
  lat: number;
  lng: number;
}

// Read-only map showing one saved address point.
export default function SavedAddressMap({ lat, lng }: SavedAddressMapProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const map = createMap(ref.current, { lat, lng }, 16);
    L.marker([lat, lng], { icon: pinIcon(), interactive: false }).addTo(map);
    return () => {
      map.remove();
    };
  }, [lat, lng]);

  return <div ref={ref} className="h-40 w-full overflow-hidden rounded-lg" />;
}
