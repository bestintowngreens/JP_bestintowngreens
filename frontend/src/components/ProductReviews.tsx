import { useEffect, useState } from "react";
import { Star, Loader2, ShieldCheck, PenLine } from "lucide-react";
import { api } from "../lib/api";
import { friendlyError } from "../lib/errorMessage";
import { useAuth } from "../context/AuthContext";
import StarRating from "./StarRating";

interface Review {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  is_verified_purchase: boolean;
  created_at: string;
  reviewer_name: string;
}

function initials(name: string) {
  const parts = (name || "Customer").trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "C";
}

export default function ProductReviews({ productId }: { productId: string }) {
  const { isLoggedIn } = useAuth();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [canReview, setCanReview] = useState<{ existing_review: any; has_purchased: string | null } | null>(null);

  const load = () => {
    setLoading(true);
    api
      .get(`/reviews/product/${productId}`)
      .then((res) => {
        setReviews(res.data.items);
        setTotal(res.data.total);
      })
      .finally(() => setLoading(false));
  };

  useEffect(load, [productId]);

  useEffect(() => {
    if (!isLoggedIn) return;
    api.get(`/reviews/product/${productId}/can-review`).then((res) => setCanReview(res.data));
  }, [productId, isLoggedIn]);

  const avgRating = reviews.length ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : 0;
  const counts = [5, 4, 3, 2, 1].map((n) => reviews.filter((r) => r.rating === n).length);

  return (
    <section className="mt-8 border-t border-ink/10 pt-6">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-display text-base font-bold text-ink">
          Ratings & reviews {total > 0 && <span className="font-body text-sm font-normal text-muted">({total})</span>}
        </h3>
        {isLoggedIn && (canReview?.has_purchased || canReview?.existing_review) && (
          <button
            type="button"
            onClick={() => setShowForm((s) => !s)}
            className="flex items-center gap-1.5 rounded-full border border-brand-green px-3 py-1.5 font-body text-xs font-semibold text-brand-green"
          >
            <PenLine size={13} />
            {canReview?.existing_review ? "Edit your review" : "Write a review"}
          </button>
        )}
      </div>

      {reviews.length > 0 && (
        <div className="mt-4 flex gap-5 rounded-xl border border-border bg-white p-4">
          <div className="shrink-0 text-center">
            <p className="font-display text-3xl font-bold text-ink">{avgRating.toFixed(1)}</p>
            <StarRating rating={Math.round(avgRating)} />
            <p className="mt-1 font-body text-[11px] text-muted">{total} rating{total === 1 ? "" : "s"}</p>
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            {[5, 4, 3, 2, 1].map((n, i) => {
              const pct = reviews.length ? Math.round((counts[i] / reviews.length) * 100) : 0;
              return (
                <div key={n} className="flex items-center gap-2 font-body text-[11px] text-muted">
                  <span className="w-3 text-right">{n}</span>
                  <Star size={10} className="fill-yellow-400 text-yellow-400" />
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/10">
                    <div className="h-full rounded-full bg-brand-green" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="w-7 text-right">{counts[i]}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {showForm && (
        <ReviewForm
          productId={productId}
          existing={canReview?.existing_review}
          hasPurchased={!!canReview?.has_purchased}
          onDone={() => {
            setShowForm(false);
            load();
          }}
        />
      )}

      {isLoggedIn && canReview && !canReview.has_purchased && !canReview.existing_review && (
        <p className="mt-3 font-body text-xs text-muted">Only customers who have bought this product can review it.</p>
      )}

      {loading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="animate-spin text-ink/30" size={20} />
        </div>
      ) : reviews.length === 0 ? (
        <p className="mt-4 font-body text-sm text-muted">No reviews yet. Be the first to share what you think.</p>
      ) : (
        <div className="mt-4 space-y-3">
          {reviews.map((r) => (
            <article key={r.id} className="rounded-xl border border-border bg-white p-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-panel font-body text-xs font-bold text-ink">
                  {initials(r.reviewer_name)}
                </div>
                <div className="min-w-0">
                  <p className="font-body text-sm font-semibold text-ink">{r.reviewer_name || "Customer"}</p>
                  <p className="font-body text-[11px] text-muted">{new Date(r.created_at).toLocaleDateString()}</p>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <StarRating rating={r.rating} />
                {r.is_verified_purchase && (
                  <span className="flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 font-body text-[10px] font-semibold text-green-700">
                    <ShieldCheck size={11} /> Verified purchase
                  </span>
                )}
              </div>
              {r.title && <p className="mt-2 font-body text-sm font-semibold text-ink">{r.title}</p>}
              {r.body && <p className="mt-1 font-body text-sm leading-relaxed text-ink/80">{r.body}</p>}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function ReviewForm({
  productId,
  existing,
  hasPurchased,
  onDone,
}: {
  productId: string;
  existing: { rating: number; title: string | null; body: string | null } | null | undefined;
  hasPurchased: boolean;
  onDone: () => void;
}) {
  const [rating, setRating] = useState(existing?.rating || 0);
  const [title, setTitle] = useState(existing?.title || "");
  const [body, setBody] = useState(existing?.body || "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    if (rating < 1) {
      setError("Please select a star rating.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await api.post("/reviews", { product_id: productId, rating, title: title || null, body: body || null });
      onDone();
    } catch (err: any) {
      setError(friendlyError(err, "Couldn't submit your review."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-border bg-white p-4">
      {hasPurchased && (
        <p className="flex items-center gap-1 font-body text-xs font-semibold text-green-700">
          <ShieldCheck size={12} /> You bought this, so your review shows as a verified purchase.
        </p>
      )}
      <div>
        <p className="mb-1 font-body text-xs font-semibold text-ink">Your rating</p>
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} onClick={() => setRating(n)} type="button" aria-label={`${n} stars`}>
              <Star size={26} className={n <= rating ? "fill-yellow-400 text-yellow-400" : "text-ink/20"} />
            </button>
          ))}
        </div>
      </div>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Headline (optional)"
        className="w-full rounded-lg border border-border px-3 py-2 font-body text-sm text-ink"
      />
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="How was the freshness, quality and packing?"
        rows={3}
        className="w-full rounded-lg border border-border px-3 py-2 font-body text-sm text-ink"
      />
      {error && <p className="font-body text-xs text-red-600">{error}</p>}
      <button
        onClick={submit}
        disabled={submitting}
        className="w-full rounded-lg bg-brand-green py-2.5 font-body text-sm font-semibold text-white disabled:opacity-50"
      >
        {submitting ? "Submitting…" : existing ? "Update review" : "Submit review"}
      </button>
    </div>
  );
}
