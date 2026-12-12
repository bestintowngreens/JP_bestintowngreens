import { friendlyError } from "../lib/errorMessage";
import { useEffect, useState } from "react";
import { Star, Loader2, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";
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

  const avgRating = reviews.length
    ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length
    : 0;

  return (
    <div className="mt-8 border-t border-ink/10 pt-6">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-sm font-bold text-ink md:text-base">
          Reviews {total > 0 && `(${total})`}
        </h3>
        {isLoggedIn && (
          <button
            onClick={() => setShowForm((s) => !s)}
            className="font-body text-xs font-semibold text-pink underline"
          >
            {canReview?.existing_review ? "Edit your review" : "Write a review"}
          </button>
        )}
      </div>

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

      {loading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="animate-spin text-ink/30" size={20} />
        </div>
      ) : reviews.length === 0 ? (
        <p className="mt-4 font-body text-sm text-muted">
          No reviews yet — be the first to share what you think.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {reviews.map((r) => (
            <div key={r.id} className="border-b border-ink/5 pb-4 last:border-0">
              <div className="flex items-center gap-2">
                <StarRating rating={r.rating} />
                {r.is_verified_purchase && (
                  <span className="flex items-center gap-1 font-body text-[10px] font-semibold text-green-700">
                    <ShieldCheck size={11} /> Verified Purchase
                  </span>
                )}
              </div>
              {r.title && <p className="mt-1 font-body text-sm font-semibold text-ink">{r.title}</p>}
              {r.body && <p className="mt-1 font-body text-sm text-ink/80">{r.body}</p>}
              <p className="mt-1 font-body text-xs text-muted">
                {r.reviewer_name} · {new Date(r.created_at).toLocaleDateString()}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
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
    <div className="mt-3 rounded-card bg-cream p-3">
      {hasPurchased && (
        <p className="mb-2 flex items-center gap-1 font-body text-xs font-semibold text-green-700">
          <ShieldCheck size={12} /> You purchased this — your review will show as Verified Purchase
        </p>
      )}
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} onClick={() => setRating(n)} type="button">
            <Star size={22} className={n <= rating ? "fill-yellow-400 text-yellow-400" : "text-ink/20"} />
          </button>
        ))}
      </div>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Review title (optional)"
        className="mt-2 w-full rounded-card border border-ink/10 p-2 font-body text-sm text-ink"
      />
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Share your experience with this product..."
        rows={3}
        className="mt-2 w-full rounded-card border border-ink/10 p-2 font-body text-sm text-ink"
      />
      {error && <p className="mt-1 font-body text-xs text-pink">{error}</p>}
      <button
        onClick={submit}
        disabled={submitting}
        className="mt-2 rounded-card bg-pink px-4 py-2 font-body text-xs font-semibold text-white disabled:opacity-50"
      >
        {submitting ? "Submitting..." : existing ? "Update review" : "Submit review"}
      </button>
    </div>
  );
}
