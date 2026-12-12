import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Loader2, X } from "lucide-react";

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

  useEffect(() => {
    if (!isOpen || !containerRef.current) return;
    const first = start ?? DEFAULT_CENTRE;
    pointRef.current = first;

    const map = L.map(containerRef.current).setView([first.lat, first.lng], start ? 17 : 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    // A plain styled pin, so the marker shows without loading Leaflet's image files.
    const icon = L.divIcon({
      className: "",
      html: '<div style="width:22px;height:22px;border-radius:50%;background:#0C831F;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>',
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });
    const marker = L.marker([first.lat, first.lng], { draggable: true, icon }).addTo(map);

    let circle: L.Circle | null = null;
    if (start && accuracy) {
      circle = L.circle([first.lat, first.lng], { radius: accuracy, color: "#0C831F", weight: 1, fillOpacity: 0.1 }).addTo(map);
    }

    const place = (lat: number, lng: number) => {
      pointRef.current = { lat, lng };
      marker.setLatLng([lat, lng]);
      circle?.setLatLng([lat, lng]);
    };

    marker.on("dragend", () => {
      const p = marker.getLatLng();
      place(p.lat, p.lng);
    });
    map.on("click", (e: L.LeafletMouseEvent) => place(e.latlng.lat, e.latlng.lng));

    // Let the modal finish opening before Leaflet measures its container.
    setTimeout(() => map.invalidateSize(), 150);

    return () => {
      map.remove();
    };
  }, [isOpen, start, accuracy]);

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
        <p className="mt-2 text-center font-body text-[10px] text-gray-400">Map data © OpenStreetMap contributors</p>
      </div>
    </div>
  );
}
