import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { MapPin, Plus, Search, Trash2 } from "lucide-react";
import ConfirmModal from "../../components/ConfirmModal";
import { useToast } from "../../components/admin/Toast";
import { adminApi } from "../../lib/adminApi";
import { friendlyError } from "../../lib/errorMessage";
import { COIMBATORE_CENTRE, createMap, pinIcon } from "../../lib/leafletMap";

// Delivery is defined by localities. Find one by name or PIN, or click the map.
// The map lookup supplies the exact spot and PIN. Each confirmed locality
// serves a 7 km radius.
interface Locality {
  id: string;
  name: string;
  city: string;
  pincode: string | null;
  lat: number;
  lng: number;
  is_active: boolean;
}

interface Match {
  label: string;
  pincode: string;
  city: string;
  state: string;
  lat: number;
  lng: number;
}

const SERVICE_RADIUS_M = 7000;

export default function AdminDeliveryAreas() {
  const toast = useToast();
  const [items, setItems] = useState<Locality[]>([]);
  const [loading, setLoading] = useState(true);

  // Finder
  const [query, setQuery] = useState("");
  const [city, setCity] = useState("Coimbatore");
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<Match[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<Locality | null>(null);

  // Map
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInst = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const zonesRef = useRef<L.LayerGroup | null>(null);
  const itemsRef = useRef<Locality[]>([]);
  const [spot, setSpot] = useState<{ lat: number; lng: number } | null>(null);
  const [spotName, setSpotName] = useState("");
  const [spotPin, setSpotPin] = useState("");
  const [spotLabel, setSpotLabel] = useState("");
  const [spotBusy, setSpotBusy] = useState(false);

  // Draw a 7 km zone for each active locality.
  const drawZones = () => {
    const layer = zonesRef.current;
    if (!layer) return;
    layer.clearLayers();
    itemsRef.current
      .filter((l) => l.is_active)
      .forEach((l) =>
        L.circle([l.lat, l.lng], {
          radius: SERVICE_RADIUS_M,
          color: "#0C831F",
          weight: 1.5,
          fillColor: "#0C831F",
          fillOpacity: 0.12,
          interactive: false,
        }).addTo(layer)
      );
  };

  const placeMarker = (lat: number, lng: number) => {
    const map = mapInst.current;
    if (!map) return;
    if (!markerRef.current) {
      markerRef.current = L.marker([lat, lng], { icon: pinIcon() }).addTo(map);
    } else {
      markerRef.current.setLatLng([lat, lng]);
    }
  };

  // Reads the address and PIN at a spot. Used by map clicks and finder picks.
  const readSpot = async (lat: number, lng: number) => {
    setSpot({ lat, lng });
    setSpotBusy(true);
    setSpotName("");
    setSpotPin("");
    setSpotLabel("");
    try {
      const { data } = await adminApi.get<Match>("/admin/delivery-localities/reverse", { params: { lat, lng } });
      setSpotLabel(data.label || "");
      setSpotPin(data.pincode || "");
      setSpotName((data.label || "").split(",")[0]?.trim() || "");
      if (data.city) setCity(data.city);
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't read that spot. Try another point."));
      setSpot(null);
    } finally {
      setSpotBusy(false);
    }
  };

  // Create the map once.
  useEffect(() => {
    if (!mapRef.current) return;
    const map = createMap(mapRef.current, COIMBATORE_CENTRE, 11);
    zonesRef.current = L.layerGroup().addTo(map);
    mapInst.current = map;
    map.on("click", (e: L.LeafletMouseEvent) => {
      placeMarker(e.latlng.lat, e.latlng.lng);
      readSpot(e.latlng.lat, e.latlng.lng);
    });
    drawZones();
    return () => {
      markerRef.current = null;
      zonesRef.current = null;
      mapInst.current = null;
      map.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Redraw the 7 km zones whenever the locality list changes.
  useEffect(() => {
    itemsRef.current = items;
    drawZones();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  const load = async () => {
    try {
      const { data } = await adminApi.get<{ items: Locality[] }>("/admin/delivery-localities");
      setItems(data.items);
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't load delivery areas"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Finder: a locality name or a 6-digit PIN.
  const search = async () => {
    const q = query.trim();
    setSearchError(null);
    setMatches([]);
    if (q.length < 2) {
      setSearchError("Type a locality name or a 6-digit PIN.");
      return;
    }
    setSearching(true);
    try {
      const { data } = await adminApi.get<{ items: Match[] }>("/admin/delivery-localities/search", {
        params: { name: q, city: city.trim() || "Coimbatore" },
      });
      if (!data.items.length) setSearchError("No match in Tamil Nadu. Check the spelling or PIN.");
      setMatches(data.items);
      if (data.items[0]) mapInst.current?.flyTo([data.items[0].lat, data.items[0].lng], 13);
    } catch (err) {
      setSearchError(friendlyError(err, "Search failed. Please try again."));
    } finally {
      setSearching(false);
    }
  };

  // Pick a finder match: move the map there and read the spot so it can be confirmed.
  const pickMatch = (m: Match) => {
    mapInst.current?.flyTo([m.lat, m.lng], 13);
    placeMarker(m.lat, m.lng);
    readSpot(m.lat, m.lng);
  };

  const addSpot = async () => {
    if (!spot || !spotName.trim()) {
      toast.error("Enter a locality name for this spot.");
      return;
    }
    setAdding(true);
    try {
      await adminApi.post("/admin/delivery-localities", {
        name: spotName.trim(),
        city: city.trim() || "Coimbatore",
        pincode: spotPin || null,
        lat: spot.lat,
        lng: spot.lng,
      });
      toast.success(`${spotName.trim()} added${spotPin ? ` (PIN ${spotPin})` : ""}`);
      setSpot(null);
      setSpotName("");
      setSpotPin("");
      setSpotLabel("");
      markerRef.current?.remove();
      markerRef.current = null;
      setMatches([]);
      setQuery("");
      await load();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't add that locality"));
    } finally {
      setAdding(false);
    }
  };

  const toggle = async (l: Locality) => {
    try {
      await adminApi.patch(`/admin/delivery-localities/${l.id}`, { is_active: !l.is_active });
      toast.success(l.is_active ? `${l.name} paused` : `${l.name} resumed`);
      await load();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't update that locality"));
    }
  };

  const remove = async () => {
    if (!removeTarget) return;
    const target = removeTarget;
    setRemoveTarget(null);
    try {
      await adminApi.delete(`/admin/delivery-localities/${target.id}`);
      toast.success(`${target.name} removed`);
      await load();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't remove that locality"));
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold text-ink">Delivery areas</h1>
        <p className="font-body text-sm text-gray-500">
          Find a locality by name or PIN, or click the map. Each confirmed locality delivers within 7 km.
        </p>
      </div>

      <section className="rounded-xl border border-border bg-white p-4">
        <h2 className="mb-3 font-body text-sm font-semibold text-ink">Find a location</h2>
        <div className="flex flex-col gap-2 md:flex-row">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && search()}
            placeholder="Locality name or 6-digit PIN, e.g. Keeranatham or 641035"
            className="flex-1 rounded-lg border border-border px-3 py-2 font-body text-sm outline-none focus:ring-2 focus:ring-pink/20"
          />
          <input
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="City"
            className="rounded-lg border border-border px-3 py-2 font-body text-sm outline-none focus:ring-2 focus:ring-pink/20 md:w-48"
          />
          <button
            type="button"
            onClick={search}
            disabled={searching}
            className="flex items-center justify-center gap-2 rounded-lg bg-brand-green px-4 py-2 font-body text-sm font-semibold text-white disabled:opacity-60"
          >
            <Search size={16} /> {searching ? "Searching…" : "Find"}
          </button>
        </div>

        {searchError && <p className="mt-3 font-body text-xs text-red-600">{searchError}</p>}

        {matches.length > 0 && (
          <div className="mt-3 divide-y divide-border rounded-lg border border-border">
            {matches.map((m, i) => (
              <div key={`${m.label}-${i}`} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-body text-sm text-ink">{m.label}</p>
                  <p className="font-body text-xs text-gray-500">
                    PIN {m.pincode || "not given"} · {m.lat.toFixed(4)}, {m.lng.toFixed(4)}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={() => pickMatch(m)}
                    className="rounded-lg border border-border px-3 py-1.5 font-body text-xs font-semibold text-ink hover:bg-panel"
                  >
                    Show on map
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery(m.label.split(",")[0]?.trim() || query);
                      pickMatch(m);
                    }}
                    className="flex items-center gap-1 rounded-lg border border-brand-green px-3 py-1.5 font-body text-xs font-semibold text-brand-green"
                  >
                    <Plus size={14} /> Use this
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-border bg-white p-4">
        <h2 className="mb-1 font-body text-sm font-semibold text-ink">Map</h2>
        <p className="mb-3 font-body text-xs text-gray-500">
          Green zones show each active locality's 7 km delivery area. Click the map to pick a spot, and the address and PIN fill in.
        </p>
        <div ref={mapRef} className="h-80 w-full overflow-hidden rounded-lg" />
        {spot && (
          <div className="mt-3 space-y-2">
            <p className="font-body text-xs text-gray-500">
              {spotBusy ? "Reading this spot…" : `${spotLabel || "No address found"} · PIN ${spotPin || "not given"}`}
            </p>
            <div className="flex flex-col gap-2 md:flex-row">
              <input
                value={spotName}
                onChange={(e) => setSpotName(e.target.value)}
                placeholder="Locality name"
                className="flex-1 rounded-lg border border-border px-3 py-2 font-body text-sm outline-none focus:ring-2 focus:ring-pink/20"
              />
              <button
                type="button"
                onClick={addSpot}
                disabled={adding || spotBusy}
                className="rounded-lg bg-brand-green px-4 py-2 font-body text-sm font-semibold text-white disabled:opacity-60"
              >
                Confirm this location
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-border bg-white">
        <div className="border-b border-border px-4 py-3">
          <h2 className="font-body text-sm font-semibold text-ink">Localities ({items.length})</h2>
        </div>
        {loading ? (
          <p className="p-4 font-body text-sm text-gray-500">Loading…</p>
        ) : items.length === 0 ? (
          <p className="flex items-center gap-2 p-4 font-body text-sm text-gray-500">
            <MapPin size={16} /> No localities yet. Find one above or click the map.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {items.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-body text-sm font-semibold text-ink">{l.name}</p>
                  <p className="font-body text-xs text-gray-500">
                    {l.city} · PIN {l.pincode || "not given"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-body text-xs font-semibold ${
                      l.is_active ? "bg-green-50 text-brand-green" : "bg-gray-100 text-gray-500"
                    }`}
                  >
                    {l.is_active ? "Delivering" : "Paused"}
                  </span>
                  <button
                    type="button"
                    onClick={() => toggle(l)}
                    className="rounded-lg border border-border px-3 py-1.5 font-body text-xs font-semibold text-ink hover:bg-panel"
                  >
                    {l.is_active ? "Pause" : "Resume"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemoveTarget(l)}
                    aria-label={`Remove ${l.name}`}
                    className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmModal
        isOpen={!!removeTarget}
        title="Remove locality?"
        message={`Remove ${removeTarget?.name ?? ""}? Customers in its 7 km area will no longer be able to order there.`}
        confirmLabel="Remove"
        danger
        onConfirm={remove}
        onCancel={() => setRemoveTarget(null)}
      />
    </div>
  );
}
