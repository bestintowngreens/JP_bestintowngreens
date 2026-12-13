import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { Loader2, X } from "lucide-react";
import { COIMBATORE_CENTRE, createMap, pinIcon } from "../lib/leafletMap";

interface MapPinPickerProps {
  isOpen: boolean;
  start: { lat: number; lng: number } | null;
  accuracy?: number | null;
  onClose: () => void;
  onConfirm: (point: { lat: number; lng: number }) => Promise<void> | void;
}

export default function MapPinPicker({ isOpen, start, accuracy, onClose, onConfirm }: MapPinPickerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pointRef = useRef<{ lat: number; lng: number }>(start ?? COIMBATORE_CENTRE);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen || !containerRef.current) return;
    const first = start ?? COIMBATORE_CENTRE;
    pointRef.current = first;

    const map = createMap(containerRef.current, first, start ? 17 : 13);
    const marker = L.marker([first.lat, first.lng], { icon: pinIcon(), draggable: true }).addTo(map);

    marker.on("dragend", () => {
      const p = marker.getLatLng();
      pointRef.current = { lat: p.lat, lng: p.lng };
    });
    map.on("click", (e: L.LeafletMouseEvent) => {
      pointRef.current = { lat: e.latlng.lat, lng: e.latlng.lng };
      marker.setLatLng(e.latlng);
    });

    return () => {
      map.remove();
    };
  }, [isOpen, start]);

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
      <div ref={containerRef} className="min-h-0 flex-1" />
      <div className="border-t border-border p-4">
        <button
          onClick={confirm}
          disabled={saving}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-green py-3 font-body text-sm font-semibold text-white disabled:opacity-60"
        >
          {saving && <Loader2 size={16} className="animate-spin" />}
          Confirm this spot
        </button>
      </div>
    </div>
  );
}
