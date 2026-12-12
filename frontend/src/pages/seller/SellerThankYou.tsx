import { Link } from "react-router-dom";
import { CheckCircle } from "lucide-react";

export default function SellerThankYou() {
  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center">
      <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-50">
        <CheckCircle size={32} className="text-green-600" />
      </div>
      <h1 className="font-display text-xl font-bold text-ink">Application Received</h1>
      <p className="mt-2 font-body text-sm text-muted">
        Thank you for your interest in selling on JP's Best in Town. Our team will review your application and respond soon.
      </p>
      <div className="mt-6 space-y-2">
        <Link to="/" className="block rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white">
          Back to Home
        </Link>
        <Link to="/seller/register" className="block font-body text-sm text-muted hover:text-pink">
          Submit another application
        </Link>
      </div>
    </div>
  );
}