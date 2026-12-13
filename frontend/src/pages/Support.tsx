import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { Loader2, Mail, MessageCircle, Phone, LifeBuoy } from "lucide-react";
import { api } from "../lib/api";
import { friendlyError } from "../lib/errorMessage";
import { SUPPORT } from "../lib/supportContact";
import { useAuth } from "../context/AuthContext";

const KINDS = [
  { value: "cancel", label: "Cancel my order" },
  { value: "refund", label: "Refund question" },
  { value: "delivery", label: "Delivery issue" },
  { value: "other", label: "Something else" },
];

interface MyRequest {
  id: string;
  kind: string;
  status: string;
  message: string;
  created_at: string;
}

export default function Support() {
  const { isLoggedIn } = useAuth();
  const [params] = useSearchParams();
  const [kind, setKind] = useState(params.get("kind") || "cancel");
  const [orderNumber, setOrderNumber] = useState(params.get("order") || "");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [mine, setMine] = useState<MyRequest[]>([]);

  const loadMine = () => {
    if (!isLoggedIn) return;
    api
      .get<{ items: MyRequest[] }>("/support/requests")
      .then((res) => setMine(res.data.items))
      .catch(() => setMine([]));
  };

  useEffect(loadMine, [isLoggedIn]);

  const submit = async () => {
    setError(null);
    if (message.trim().length < 5) {
      setError("Please describe your request in a few words.");
      return;
    }
    setSubmitting(true);
    try {
      const { data } = await api.post<{ reference: string }>("/support/requests", {
        kind,
        order_number: orderNumber.trim() || null,
        message: message.trim(),
      });
      setReference(data.reference);
      setMessage("");
      loadMine();
    } catch (err) {
      setError(friendlyError(err, "Couldn't send your request. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const channels = [
    SUPPORT.phone && { icon: Phone, label: "Call us", value: SUPPORT.phone, href: `tel:${SUPPORT.phone}` },
    SUPPORT.whatsapp && {
      icon: MessageCircle,
      label: "WhatsApp",
      value: `+${SUPPORT.whatsapp}`,
      href: `https://wa.me/${SUPPORT.whatsapp}`,
    },
    SUPPORT.email && { icon: Mail, label: "Email", value: SUPPORT.email, href: `mailto:${SUPPORT.email}` },
  ].filter(Boolean) as { icon: any; label: string; value: string; href: string }[];

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:py-10">
      <Helmet>
        <title>Help & support | JP's Best in Town</title>
        <meta name="description" content="Contact JP's Best in Town support for order, delivery and refund help." />
      </Helmet>

      <div className="flex items-center gap-2">
        <LifeBuoy size={22} className="text-brand-green" />
        <h1 className="font-display text-xl font-bold text-ink">Help & support</h1>
      </div>
      <p className="mt-1 font-body text-sm text-gray-500">
        Orders can't be cancelled in the app once placed. Contact us and we'll take care of it.
      </p>

      <section className="mt-6 space-y-3">
        {channels.length > 0 ? (
          channels.map((c) => (
            <a
              key={c.label}
              href={c.href}
              target={c.href.startsWith("http") ? "_blank" : undefined}
              rel="noopener"
              className="flex items-center gap-3 rounded-xl border border-border bg-white p-4 hover:bg-panel"
            >
              <c.icon size={20} className="text-brand-green" />
              <div>
                <p className="font-body text-sm font-semibold text-ink">{c.label}</p>
                <p className="font-body text-xs text-gray-500">{c.value}</p>
              </div>
            </a>
          ))
        ) : (
          <p className="font-body text-sm text-gray-500">Contact details will appear here shortly.</p>
        )}
        <p className="font-body text-xs text-gray-500">Support hours: {SUPPORT.hours}</p>
      </section>

      <section className="mt-8 rounded-xl border border-border bg-white p-4">
        <h2 className="font-body text-sm font-semibold text-ink">Raise a request</h2>
        {!isLoggedIn ? (
          <p className="mt-2 font-body text-sm text-gray-500">
            <Link to="/login" className="font-semibold text-brand-green underline">
              Log in
            </Link>{" "}
            to raise a request about an order.
          </p>
        ) : reference ? (
          <div className="mt-3 rounded-lg bg-green-50 p-3">
            <p className="font-body text-sm font-semibold text-brand-green">Request received</p>
            <p className="font-body text-xs text-gray-600">
              Reference <span className="font-semibold">{reference}</span>. We'll contact you on your registered phone.
            </p>
            <button
              type="button"
              onClick={() => setReference(null)}
              className="mt-2 font-body text-xs font-semibold text-brand-green underline"
            >
              Raise another request
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            <div>
              <label className="font-body text-xs font-semibold text-ink">What is it about?</label>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 font-body text-sm"
              >
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-body text-xs font-semibold text-ink">Order number (optional)</label>
              <input
                value={orderNumber}
                onChange={(e) => setOrderNumber(e.target.value)}
                placeholder="e.g. JP00000012"
                className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-body text-sm"
              />
            </div>
            <div>
              <label className="font-body text-xs font-semibold text-ink">Tell us more</label>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={4}
                maxLength={1000}
                placeholder="What happened, and what would you like us to do?"
                className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-body text-sm"
              />
            </div>
            {error && <p className="font-body text-xs text-red-600">{error}</p>}
            <button
              type="button"
              onClick={submit}
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-green py-3 font-body text-sm font-semibold text-white disabled:opacity-60"
            >
              {submitting && <Loader2 size={16} className="animate-spin" />}
              Send request
            </button>
          </div>
        )}
      </section>

      {isLoggedIn && mine.length > 0 && (
        <section className="mt-8">
          <h2 className="font-body text-sm font-semibold text-ink">Your requests</h2>
          <div className="mt-2 divide-y divide-border rounded-xl border border-border bg-white">
            {mine.map((r) => (
              <div key={r.id} className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-body text-sm text-ink">{r.message}</p>
                  <p className="font-body text-xs text-gray-500">
                    {new Date(r.created_at).toLocaleDateString()} · Ref {r.id.slice(0, 8).toUpperCase()}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-panel px-2.5 py-0.5 font-body text-xs font-semibold text-ink">
                  {r.status === "open" ? "Open" : r.status === "in_progress" ? "In progress" : "Resolved"}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
