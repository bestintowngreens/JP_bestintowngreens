import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Loader2, X } from "lucide-react";
import { olaStyleUrl, OLA_ATTRIBUTION, OLA_MAP_SETUP_MESSAGE } from "../lib/olaMap";

interface MapPinPickerProps {
  isOpen: boolean;
  start: { lat: number; lng: number } | null;
  accuracy?: number | null;
  onClose: () => void;
  onConfirm: (point: { lat: number; lng: number }) => Promise<void> | void;
}

// Coimbatore city centre, used when there is no GPS fix yet.
const DEFAULT_CENTRE = { lat: 11.0168, lng: 76.9558 };

export default function MapPinPicker({ isOpen, start, accuracy, onClose, onConfirm }: MapPinPickerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pointRef = useRef<{ lat: number; lng: number }>(start ?? DEFAULT_CENTRE);
  const [saving, setSaving] = useState(false);
  const styleUrl = olaStyleUrl();

  useEffect(() => {
    if (!isOpen || !containerRef.current || !styleUrl) return;
    const first = start ?? DEFAULT_CENTRE;
    pointRef.current = first;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleUrl,
      center: [first.lng, first.lat],
      zoom: start ? 17 : 13,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const el = document.createElement("div");
    el.style.cssText =
      "width:22px;height:22px;border-radius:50%;background:#0C831F;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)";
    const marker = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([first.lng, first.lat]).addTo(map);

    marker.on("dragend", () => {
      const p = marker.getLngLat();
      pointRef.current = { lat: p.lat, lng: p.lng };
    });
    map.on("click", (e) => {
      pointRef.current = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      marker.setLngLat(e.lngLat);
    });

    return () => {
      marker.remove();
      map.remove();
    };
  }, [isOpen, start, styleUrl]);

  if (!isOpen) return null;

  const confirm = async () => {
    setSaving(true);
    try {
      await onConfirm(pointRef.current);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="font-display text-base font-bold text-ink">Drop the pin on your door</h2>
        <button onClick={onClose} aria-label="Close" className="p-1 text-gray-400">
          <X size={18} />
        </button>
      </div>
      <p className="px-4 py-2 font-body text-xs text-gray-500">
        Drag the green pin to your exact entrance, or tap the map. Then confirm.
        {accuracy ? ` GPS accuracy about ${Math.round(accuracy)} m.` : ""}
      </p>
      {styleUrl ? (
        <div ref={containerRef} className="min-h-0 flex-1" />
      ) : (
        <div className="flex flex-1 items-center justify-center p-6 text-center font-body text-sm text-gray-500">
          {OLA_MAP_SETUP_MESSAGE}
        </div>
      )}
      <div className="border-t border-border p-4">
        <button
          onClick={confirm}
          disabled={saving || !styleUrl}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-green py-3 font-body text-sm font-semibold text-white disabled:opacity-60"
        >
          {saving && <Loader2 size={16} className="animate-spin" />}
          Confirm this spot
        </button>
        <p className="mt-2 text-center font-body text-[10px] text-gray-400">{OLA_ATTRIBUTION}</p>
      </div>
    </div>
  );
}
