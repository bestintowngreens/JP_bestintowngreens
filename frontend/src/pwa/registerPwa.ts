import { registerSW } from "virtual:pwa-register";

// Registers the service worker that vite-plugin-pwa generates. Chrome and
// Edge only offer "Install app" when a service worker is registered, so this
// must run in the app entry. Updates apply automatically on the next load.
registerSW({ immediate: true });
