import { ChevronLeft, ChevronRight } from "lucide-react";

// Shared Prev/Next control for the admin list pages (Products, Orders,
// Customers) now that their backends return {items, total, page,
// page_size} instead of the entire table. Deliberately just Prev/Next
// plus an item range, not numbered page buttons — simplest thing that's
// still fully usable, and avoids guessing at a page-count UI before any
// of these lists have enough real data to know what feels right.
export default function AdminPagination({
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
