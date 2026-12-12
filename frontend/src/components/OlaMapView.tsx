import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { olaStyleUrl, OLA_ATTRIBUTION } from "../lib/olaMap";

/** Read-only Ola map showing one saved point, e.g. a saved address. */
export default function OlaMapView({ lat, lng, height = 160 }: { lat: number; lng: number; height?: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const styleUrl = olaStyleUrl();

  useEffect(() => {
    if (!containerRef.current || !styleUrl) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleUrl,
      center: [lng, lat],
      zoom: 16,
      interactive: false,
      attributionControl: { compact: true },
    });
    new maplibregl.Marker({ color: "#0C831F" }).setLngLat([lng, lat]).addTo(map);
    return () => map.remove();
  }, [lat, lng, styleUrl]);

  if (!styleUrl) return null;
  return (
    <div className="mt-2">
      <div ref={containerRef} className="w-full overflow-hidden rounded-lg" style={{ height }} />
      <p className="mt-1 font-body text-[10px] text-gray-400">{OLA_ATTRIBUTION}</p>
    </div>
  );
}
