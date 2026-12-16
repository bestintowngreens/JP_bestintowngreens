import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      // Deliberately NOT configuring any runtimeCaching for API routes here.
      // The default behavior only precaches the build's own static assets
      // (JS/CSS/fonts/images from `dist`) — it does not intercept or cache
      // fetch() calls to /api/*. That's the right default for a live store:
      // caching product/price/stock responses in a service worker would
      // risk showing stale prices or "in stock" on something that's since
      // sold out, which is worse than the page just not being available
      // offline at all.
      // Adds the push and notification-click handlers to the generated service worker.
      workbox: { importScripts: ["/push-sw.js"] },
      includeAssets: ["brand-mark.svg"],
      manifest: {
        name: "DailyGrabs — Every Mom's Choice",
        short_name: "DailyGrabs",
        description: "Fresh vegetables, fruits, groceries, snacks and homemade favourites.",
        start_url: "/",
        display: "standalone",
        background_color: "#F8FAF7",
        theme_color: "#15803D",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "/icon-512-maskable.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
    }),
  ],
  server: { port: 5173 },
});
