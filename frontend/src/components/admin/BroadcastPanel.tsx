import { useEffect, useState } from "react";
import { adminApi } from "../../lib/adminApi";
import { friendlyError } from "../../lib/errorMessage";
import { useToast } from "./Toast";

interface Message {
  id: string;
  label: string | null;
  title: string;
  body: string;
  url: string;
  recipients?: number;
  sent?: number;
  sent_at?: string | null;
}

type Tab = "send" | "favourites" | "history";

const field = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const button = "rounded-lg px-3 py-1.5 text-sm font-medium";

// Sends offers and announcements, keeps favourite messages for reuse, and shows the history.
export default function BroadcastPanel() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("send");

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("/");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  const [favourites, setFavourites] = useState<Message[]>([]);
  const [history, setHistory] = useState<Message[]>([]);
  const [editing, setEditing] = useState<Message | null>(null);

  const loadFavourites = () =>
    adminApi
      .get<{ items: Message[] }>("/admin/push/favourites")
      .then((r) => setFavourites(r.data.items))
      .catch((err) => toast.error(friendlyError(err, "Couldn't load saved messages")));

  const loadHistory = () =>
    adminApi
      .get<{ items: Message[] }>("/admin/push/history")
      .then((r) => setHistory(r.data.items))
      .catch((err) => toast.error(friendlyError(err, "Couldn't load history")));

  useEffect(() => {
    loadFavourites();
    loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasNewMessage = () => title.trim() && body.trim();

  const send = async (favourite?: Message) => {
    const name = favourite ? favourite.title : title.trim();
    if (!favourite && !hasNewMessage()) {
      toast.error("Add a title and a message");
      return;
    }
    if (!window.confirm(`Send "${name}" to every customer who turned notifications on?`)) return;
    setBusy(true);
    try {
      const payload = favourite
        ? { favourite_id: favourite.id }
        : { title: title.trim(), body: body.trim(), url: url.trim() || "/" };
      const { data } = await adminApi.post<{ recipients: number; sent: number }>("/admin/push/broadcast", payload);
      toast.success(`Sent to ${data.sent} of ${data.recipients} devices`);
      if (!favourite) {
        setTitle("");
        setBody("");
        setUrl("/");
      }
      loadHistory();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't send the notification"));
    } finally {
      setBusy(false);
    }
  };

  const saveFavourite = async () => {
    if (!hasNewMessage() || !label.trim()) {
      toast.error("Add a name, a title and a message to save it");
      return;
    }
    setBusy(true);
    try {
      await adminApi.post("/admin/push/favourites", {
        label: label.trim(),
        title: title.trim(),
        body: body.trim(),
        url: url.trim() || "/",
      });
      toast.success("Saved to favourites");
      setLabel("");
      loadFavourites();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't save this message"));
    } finally {
      setBusy(false);
    }
  };

  const reuse = (m: Message) => {
    setTitle(m.title);
    setBody(m.body);
    setUrl(m.url);
    setLabel("");
    setTab("send");
  };

  const saveEdit = async () => {
    if (!editing) return;
    try {
      await adminApi.patch(`/admin/push/favourites/${editing.id}`, {
        label: editing.label ?? "",
        title: editing.title,
        body: editing.body,
        url: editing.url,
      });
      toast.success("Favourite updated");
      setEditing(null);
      loadFavourites();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't update this message"));
    }
  };

  const removeFavourite = async (m: Message) => {
    if (!window.confirm(`Delete the saved message "${m.label || m.title}"? Sent history stays.`)) return;
    try {
      await adminApi.delete(`/admin/push/favourites/${m.id}`);
      toast.success("Deleted");
      loadFavourites();
    } catch (err) {
      toast.error(friendlyError(err, "Couldn't delete this message"));
    }
  };

  const tabButton = (value: Tab, text: string) => (
    <button
      type="button"
      onClick={() => setTab(value)}
      className={`${button} ${tab === value ? "bg-green-700 text-white" : "border text-gray-700 hover:bg-gray-50"}`}
    >
      {text}
    </button>
  );

  return (
    <section className="space-y-4 rounded-xl border bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Customer notifications</h2>
        <div className="flex gap-2">
          {tabButton("send", "Send")}
          {tabButton("favourites", `Favourites (${favourites.length})`)}
          {tabButton("history", `History (${history.length})`)}
        </div>
      </div>

      {tab === "send" && (
        <div className="space-y-3">
          <p className="text-xs text-gray-600">Offers and new combos. It goes to every device that turned notifications on.</p>
          <label className="block text-sm">
            Title
            <input className={field} maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New: 12 Veggies Combo" />
          </label>
          <label className="block text-sm">
            Message
            <textarea className={field} maxLength={240} rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Fresh veggies for the family at ₹299. Tap to see it." />
          </label>
          <label className="block text-sm">
            Opens (link)
            <input className={field} maxLength={200} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="/combos" />
          </label>
          <div className="flex flex-wrap items-end gap-2 border-t pt-3">
            <label className="min-w-[12rem] flex-1 text-sm">
              Save as favourite (name)
              <input className={field} maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Weekend combo offer" />
            </label>
            <button type="button" onClick={saveFavourite} disabled={busy} className={`${button} border text-gray-800 hover:bg-gray-50 disabled:opacity-60`}>
              Save as favourite
            </button>
            <button type="button" onClick={() => send()} disabled={busy} className={`${button} bg-green-700 text-white disabled:opacity-60`}>
              {busy ? "Sending…" : "Send notification"}
            </button>
          </div>
        </div>
      )}

      {tab === "favourites" && (
        <div className="space-y-2">
          {favourites.length === 0 && (
            <p className="text-sm text-gray-600">No saved messages yet. Save one from the Send tab, and it will appear here.</p>
          )}
          {favourites.map((m) =>
            editing?.id === m.id ? (
              <div key={m.id} className="space-y-2 rounded-lg border p-3">
                <input className={field} value={editing.label ?? ""} onChange={(e) => setEditing({ ...editing, label: e.target.value })} placeholder="Name" />
                <input className={field} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
                <textarea className={field} rows={2} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
                <input className={field} value={editing.url} onChange={(e) => setEditing({ ...editing, url: e.target.value })} />
                <div className="flex gap-2">
                  <button type="button" onClick={saveEdit} className={`${button} bg-green-700 text-white`}>Save changes</button>
                  <button type="button" onClick={() => setEditing(null)} className={`${button} border`}>Cancel</button>
                </div>
              </div>
            ) : (
              <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{m.label || m.title}</p>
                  <p className="text-xs text-gray-600">{m.title} · {m.body}</p>
                  <p className="text-xs text-gray-400">Opens {m.url}</p>
                </div>
                <button type="button" onClick={() => send(m)} disabled={busy} className={`${button} bg-green-700 text-white disabled:opacity-60`}>Send again</button>
                <button type="button" onClick={() => setEditing(m)} className={`${button} border`}>Edit</button>
                <button type="button" onClick={() => removeFavourite(m)} className={`${button} border text-red-700`}>Delete</button>
              </div>
            ),
          )}
        </div>
      )}

      {tab === "history" && (
        <div className="space-y-2">
          {history.length === 0 && <p className="text-sm text-gray-600">Nothing sent yet.</p>}
          {history.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{m.title}</p>
                <p className="text-xs text-gray-600">{m.body}</p>
                <p className="text-xs text-gray-400">
                  {m.sent_at ? new Date(m.sent_at).toLocaleString() : ""} · Sent to {m.sent} of {m.recipients} devices · Opens {m.url}
                </p>
              </div>
              <button type="button" onClick={() => reuse(m)} className={`${button} border`}>Reuse</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
