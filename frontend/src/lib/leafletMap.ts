// Shared map setup for the storefront and admin: Leaflet with OpenStreetMap tiles.
// Free, no API key. Tiles are served by OpenStreetMap, so keep usage light.
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export const MAP_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const MAP_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

// Coimbatore city centre, used when there is no other starting point.
export const COIMBATORE_CENTRE = { lat: 11.0168, lng: 76.9558 };

export function createMap(el: HTMLElement, center: { lat: number; lng: number }, zoom: number): L.Map {
  const map = L.map(el, { center: [center.lat, center.lng], zoom });
  L.tileLayer(MAP_TILE_URL, { maxZoom: 19, attribution: MAP_ATTRIBUTION }).addTo(map);
  return map;
}

// A plain green dot, so no marker image has to be bundled.
export function pinIcon(): L.DivIcon {
  return L.divIcon({
    className: "",
    html: '<div style="width:22px;height:22px;border-radius:50%;background:#0C831F;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}
