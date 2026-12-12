import { Link } from "react-router-dom";

interface EmptyProductsProps {
  message?: string;
  showBackButton?: boolean;
}

export default function EmptyProducts({
  message = "Nothing here yet — check back soon.",
  showBackButton = true,
}: EmptyProductsProps) {
  return (
    <div className="flex flex-col items-center py-16 text-center">
      <svg
        className="h-20 w-20 text-gray-200"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={1}
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
        />
      </svg>
      <p className="mt-4 font-body text-base text-gray-400">{message}</p>
      {showBackButton && (
        <Link
          to="/"
          className="mt-4 rounded-full bg-pink px-6 py-2.5 font-body text-sm font-semibold text-white hover:bg-pink/90 transition-colors"
        >
          Continue Shopping
        </Link>
      )}
    </div>
  );
}