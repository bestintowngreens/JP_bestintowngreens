import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

const DISMISS_KEY = "jps-install-dismissed-at";
const DISMISS_DAYS = 7;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function recentlyDismissed(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY));
    return !!at && Date.now() - at < DISMISS_DAYS * 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

export default function InstallAppBanner() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [show, setShow] = useState(false);
  const iosHint = isIos();

  useEffect(() => {
    if (isStandalone() || recentlyDismissed()) return;

    const onPrompt = (e: Event) => {
      e.preventDefault(); // keep the browser's mini-infobar away; we show our own button
      setDeferred(e as BeforeInstallPromptEvent);
      setShow(true);
    };
    const onInstalled = () => {
      setShow(false);
      setDeferred(null);
    };

    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);

    // iPhone and iPad have no install prompt, so show the manual steps instead.
    if (iosHint) setShow(true);

    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [iosHint]);

  if (!show) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* storage blocked: the banner simply reappears next visit */
    }
    setShow(false);
  };

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    setDeferred(null);
    if (outcome === "accepted") setShow(false);
    else dismiss();
  };

  return (
    <div className="fixed inset-x-3 bottom-20 z-40 mx-auto flex max-w-md items-center gap-3 rounded-card border border-border bg-white p-3 shadow-lg md:bottom-4">
      <img src="/icon-192.png" alt="" className="h-10 w-10 rounded-lg" />
      <div className="min-w-0 flex-1">
        <p className="font-body text-sm font-semibold text-ink">Install JP's Best in Town</p>
        {deferred ? (
          <p className="font-body text-xs text-gray-500">Order faster from your home screen.</p>
        ) : (
          <p className="flex items-center gap-1 font-body text-xs text-gray-500">
            Tap <Share size={12} /> then "Add to Home Screen".
          </p>
        )}
      </div>
      {deferred && (
        <button
          onClick={install}
          className="inline-flex items-center gap-1.5 rounded-lg bg-brand-green px-3 py-2 font-body text-xs font-semibold text-white"
        >
          <Download size={14} /> Install
        </button>
      )}
      <button onClick={dismiss} aria-label="Dismiss" className="p-1 text-gray-400">
        <X size={16} />
      </button>
    </div>
  );
}
