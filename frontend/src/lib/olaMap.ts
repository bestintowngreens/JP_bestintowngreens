// Ola Maps style for MapLibre. The key is a public browser key, so set a usage
// cap for it in the Ola dashboard. Set VITE_OLA_MAPS_KEY in the frontend
// Vercel project. VITE_OLA_STYLE_NAME picks the style (default below).
const KEY = (import.meta.env.VITE_OLA_MAPS_KEY as string | undefined)?.trim() || "";
const STYLE_NAME = (import.meta.env.VITE_OLA_STYLE_NAME as string | undefined)?.trim() || "default-light-standard";

export const OLA_ATTRIBUTION = "Map data © Ola Maps";

export function olaStyleUrl(): string | null {
  if (!KEY) return null;
  return `https://api.olamaps.io/tiles/vector/v1/styles/${STYLE_NAME}/style.json?api_key=${KEY}`;
}

export const OLA_MAP_SETUP_MESSAGE = "The map isn't set up yet. Please enter your address manually.";
