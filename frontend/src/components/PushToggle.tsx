import { useEffect, useState } from "react";
import { currentSubscription, disablePush, enablePush, pushSupported } from "../lib/push";

// Turns order notifications on or off for this device.
export default function PushToggle() {
  const [supported] = useState(() => pushSupported());
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!supported) return;
    currentSubscription()
      .then((s) => setOn(!!s && Notification.permission === "granted"))
      .catch(() => setOn(false));
  }, [supported]);

  const toggle = async () => {
    setBusy(true);
    setNote("");
    try {
      if (on) {
        await disablePush();
        setOn(false);
        setNote("Order notifications are off on this device.");
      } else {
        await enablePush();
        setOn(true);
        setNote("Order notifications are on. We'll tell you when your order is placed, on its way and delivered.");
      }
    } catch (e: any) {
      setNote(e?.message || "Couldn't change notifications. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-6 border border-border bg-white p-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-body text-sm font-semibold text-ink">Order notifications</p>
          <p className="font-body text-xs text-muted">Placed, out for delivery and delivered.</p>
        </div>
        {supported && (
          <button
            type="button"
            onClick={toggle}
            disabled={busy}
            className="rounded-md bg-green-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {busy ? "Please wait…" : on ? "Turn off" : "Turn on"}
          </button>
        )}
      </div>
      {!supported && (
        <p className="mt-2 font-body text-xs text-muted">
          Notifications aren't available in this browser. On iPhone, add DailyGrabs to your Home Screen and open it from there.
        </p>
      )}
      {note && <p className="mt-2 font-body text-xs text-ink">{note}</p>}
    </div>
  );
}
