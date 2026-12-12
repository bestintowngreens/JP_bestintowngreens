import { ChevronLeft, ChevronRight } from "lucide-react";

// Prev/Next control for the seller portal's list pages (Products,
// Orders), now that their backends return {items, total, page,
// page_size} instead of every row the seller has ever had. Uses the same
// ink/muted/border tokens as the rest of the seller portal (and the admin
// console) now that both have been brought onto one design system —
// this used to intentionally diverge onto gray/pink while the seller
// portal was still on its old palette, which is no longer the case.
export default function SellerPagination({
  page,
  pageSize,
  total,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  if (total === 0) return null;

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const hasPrev = page > 1;
  const hasNext = end < total;

  return (
    <div className="mt-4 flex items-center justify-between gap-3">
      <p className="font-body text-xs text-muted">
        {start}–{end} of {total}
      </p>
      <div className="flex items-center gap-2">
        <button
          onClick={() => onPageChange(page - 1)}
          disabled={!hasPrev}
          aria-label="Previous page"
          className="flex items-center gap-1 rounded-full border border-border px-3 py-1.5 font-body text-xs font-bold text-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft size={14} />
          Prev
        </button>
        <button
          onClick={() => onPageChange(page + 1)}
          disabled={!hasNext}
          aria-label="Next page"
          className="flex items-center gap-1 rounded-full border border-border px-3 py-1.5 font-body text-xs font-bold text-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          Next
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}

