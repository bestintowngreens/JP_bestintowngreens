import { useState } from "react";
import { adminApi } from "../../lib/adminApi";
import { friendlyError } from "../../lib/errorMessage";
import { useToast } from "./Toast";

// Sends an offer or announcement to every device that turned notifications on.
export default function BroadcastPanel() {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("/");
  const [sending, setSending] = useState(false);

  const send = async () => {
    if (!title.trim() || !body.trim()) {
      toast.error("Add a title and a message");
      return;
    }
    if (!window.confirm(`Send "${title.trim()}" to every customer who turned notifications on?`)) return;
    setSending(true);
    try {
      const { data } = await adminApi.post<{ recipients: number; sent: number }>("/admin/push/broadcast", {
        title: title.trim(),
        body: body.trim(),
        url: url.trim() || "/",
      });
      toast.success(`Sent to ${data.sent} of ${data.recipients} devices`);
      setTitle("");
      setBody("");
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't send the notification"));
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border bg-white p-4">
      <h2 className="font-semibold">Send a notification to customers</h2>
      <p className="text-xs text-gray-600">
        For offers and new combos. It goes to every device that turned notifications on.
      </p>
      <label className="block text-sm">
        Title
        <input className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New: 12 Veggies Combo" />
      </label>
      <label className="block text-sm">
        Message
        <textarea className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" maxLength={240} rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Fresh veggies for the family at ₹299. Tap to see it." />
      </label>
      <label className="block text-sm">
        Opens (link)
        <input className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" maxLength={200} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="/combos" />
      </label>
      <button type="button" onClick={send} disabled={sending} className="rounded-lg bg-green-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
        {sending ? "Sending…" : "Send notification"}
      </button>
    </section>
  );
}
