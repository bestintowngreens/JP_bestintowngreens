import { Link } from "react-router-dom";

export default function SellerPending() {
  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center">
      <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-yellow-50">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#eab308" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 6v6l4 2" />
        </svg>
      </div>
      <h1 className="font-display text-xl font-bold text-ink">Application Submitted</h1>
      <p className="mt-2 font-body text-sm text-muted">
        Your seller application is under review. You'll receive an email once approved.
      </p>
      <Link to="/" className="mt-6 inline-block rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white">
        Back to Home
      </Link>
    </div>
  );
}