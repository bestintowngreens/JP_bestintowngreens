/**
 * Use the configured production host when available. Otherwise use the current
 * deployment host so canonical URLs always point at the live domain.
 */
export const SITE_URL =
  (import.meta.env.VITE_SITE_URL as string) ||
  (typeof window !== "undefined" ? window.location.origin : "http://localhost:5173");
