import { Link } from "react-router-dom";
import { Home, Search } from "lucide-react";

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center px-4 py-16 text-center">
      <h1 className="mb-2 font-display text-6xl font-bold text-pink">404</h1>
      <p className="mb-1 font-display text-lg font-bold text-ink">Page not found</p>
      <p className="mb-8 font-body text-sm text-muted">
        The page you're looking for doesn't exist or has been moved.
      </p>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Link
          to="/"
          className="flex items-center justify-center gap-2 rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white transition-colors hover:bg-pink/90"
        >
          <Home size={16} />
          Back to home
        </Link>
        <Link
          to="/shop"
          className="flex items-center justify-center gap-2 rounded-full border border-gray-200 px-6 py-2.5 font-body text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
        >
          <Search size={16} />
          Browse products
        </Link>
      </div>
    </div>
  );
}