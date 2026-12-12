import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import * as Sentry from "@sentry/react";
import App from "./App";
import "./index.css";
import "./pwa/registerPwa";

// Only initializes if VITE_SENTRY_DSN is actually set at build time — a
// local dev build with no DSN configured just skips this entirely, no
// broken behavior either way. tracesSampleRate kept low on purpose (same
// reasoning as the backend's Sentry init in main.py) to stay well within
// the free tier on routine traffic rather than sampling every page view.
// sendDefaultPii isn't set here — @sentry/react defaults it off already,
// matching the backend's explicit send_default_pii=False.
if (import.meta.env.VITE_SENTRY_DSN) {
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.MODE,
    tracesSampleRate: 0.1,
  });
}

function ErrorFallback() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="font-display text-lg font-bold text-ink">Something went wrong</h1>
      <p className="max-w-sm font-body text-sm text-ink/60">
        We've been notified and are looking into it. Try reloading the page.
      </p>
      <button
        onClick={() => window.location.reload()}
        className="rounded-card bg-pink px-4 py-2 font-body text-sm font-semibold text-white"
      >
        Reload
      </button>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Sentry.ErrorBoundary fallback={<ErrorFallback />}>
      <HelmetProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </HelmetProvider>
    </Sentry.ErrorBoundary>
  </React.StrictMode>
);