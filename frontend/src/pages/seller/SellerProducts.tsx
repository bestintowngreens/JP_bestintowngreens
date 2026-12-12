import { inr } from "../../lib/format";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { useToast } from "../../context/ToastContext";
import ConfirmModal from "../../components/ConfirmModal";
import StatusBadge from "../../components/admin/StatusBadge";
import SellerPagination from "../../components/seller/SellerPagination";
import {
  Search,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  MoreVertical,
  Pencil,
  Trash2,
  AlertCircle,
} from "lucide-react";

interface Product {
  id: string;
  title: string;
  sale_price: number;
  stock_remaining: number;
  approval_status: string;
  admin_notes: string | null;
  product_images?: { url: string }[];
}

interface PaginatedProducts {
  items: Product[];
  total: number;
  page: number;
  page_size: number;
}

type SortKey = "title" | "sale_price" | "stock_remaining" | "created_at";
type SortDir = "asc" | "desc";
type StatusFilter = "all" | "approved" | "pending" | "needs_revision" | "rejected";

const PAGE_SIZE = 20;
const LOW_STOCK_THRESHOLD = 10;

function StockCell({ stock }: { stock: number }) {
  if (stock === 0) {
    return (
      <span className="inline-flex items-center gap-1.5 font-body text-xs font-semibold text-pink">
        <span className="h-1.5 w-1.5 rounded-full bg-pink" />
        Out of stock
      </span>
    );
  }
  if (stock < LOW_STOCK_THRESHOLD) {
    return (
      <span className="inline-flex items-center gap-1.5 font-body text-xs font-semibold text-amber-600">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        {stock} left
      </span>
    );
  }
  return <span className="font-body text-xs text-muted">{stock} in stock</span>;
}

function SortHeader({
  label,
  sortKey,
  activeKey,
  dir,
  onSort,
}: {
  label: string;
  sortKey: SortKey;
  activeKey: SortKey;
  dir: SortDir;
  onSort: (key: SortKey) => void;
}) {
  const isActive = activeKey === sortKey;
  return (
    <button
      onClick={() => onSort(sortKey)}
      className={`flex items-center gap-1 font-body text-[11px] font-bold uppercase tracking-wide ${
        isActive ? "text-ink" : "text-muted hover:text-ink"
      }`}
    >
      {label}
      {isActive ? (
        dir === "asc" ? <ChevronUp size={12} strokeWidth={2.5} /> : <ChevronDown size={12} strokeWidth={2.5} />
      ) : (
        <ChevronsUpDown size={12} strokeWidth={2} className="text-border" />
      )}
    </button>
  );
}

function RowMenu({ product, onDelete }: { product: Product; onDelete: (p: Product) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  return (
    <div className="relative shrink-0" ref={ref} onClick={(e) => e.preventDefault()}>
      <button
        aria-label={`Actions for ${product.title}`}
        onClick={() => setOpen((v) => !v)}
        className="rounded-md p-1.5 text-muted hover:bg-panel hover:text-ink"
      >
        <MoreVertical size={17} />
      </button>
      {open && (
        <div className="absolute right-0 top-9 z-20 w-40 overflow-hidden rounded-lg border border-border bg-white py-1 shadow-lg">
          <Link
            to={`/seller/products/${product.id}/edit`}
            className="flex items-center gap-2 px-3 py-2 font-body text-sm text-ink hover:bg-panel"
            onClick={() => setOpen(false)}
          >
            <Pencil size={14} />
            Edit
          </Link>
          <div className="my-1 border-t border-border" />
          <button
            onClick={() => {
              setOpen(false);
              onDelete(product);
            }}
            className="flex w-full items-center gap-2 px-3 py-2 font-body text-sm font-medium text-pink hover:bg-pink/5"
          >
            <Trash2 size={14} />
            Request removal
          </button>
        </div>
      )}
    </div>
  );
}

export default function SellerProducts() {
  const { showToast } = useToast();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [pendingDelete, setPendingDelete] = useState<Product | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmBulk, setConfirmBulk] = useState(false);

  // Search/sort/status filter and pagination all happen server-side (see
  // GET /seller/products) — same approach as the admin product list, and
  // for the same reason: filtering hundreds of products with all their
  // images embedded in the browser gets slow fast.
  const load = () => {
    api
      .get<PaginatedProducts>("/seller/products", {
        params: {
          page,
          page_size: PAGE_SIZE,
          search: query.trim() || undefined,
          status: statusFilter,
          sort_by: sortKey,
          sort_dir: sortDir,
        },
      })
      .then((res) => {
        setProducts(res.data.items);
        setTotal(res.data.total);
        setSelected(new Set());
      });
  };

  useEffect(() => {
    const t = setTimeout(load, query ? 300 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, query, statusFilter, sortKey, sortDir]);

  useEffect(() => {
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, statusFilter, sortKey, sortDir]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await api.delete(`/seller/products/${pendingDelete.id}`);
      showToast(`Deletion of "${pendingDelete.title}" sent to admin for approval.`, "success");
      setPendingDelete(null);
      load();
    } catch {
      showToast("Couldn't remove that product — try again.");
    }
  };

  const toggleOne = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allSelected = !!products && products.length > 0 && products.every((p) => selected.has(p.id));
  const toggleAll = () => setSelected(allSelected || !products ? new Set() : new Set(products.map((p) => p.id)));

  const confirmBulkDelete = async () => {
    try {
      const res = await api.post<{ requested: number; already_requested: number }>("/seller/products/bulk-delete", {
        ids: Array.from(selected),
      });
      setConfirmBulk(false);
      const { requested, already_requested } = res.data;
      showToast(
        `${requested} deletion request${requested === 1 ? "" : "s"} sent for admin approval` +
          (already_requested ? ` (${already_requested} already pending)` : "") +
          ".",
        "success"
      );
      load();
    } catch {
      showToast("Couldn't send the deletion requests — try again.");
    }
  };

  if (!products) {
    return (
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-card bg-border" />
        ))}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold text-ink">My Products ({total})</h1>
        <div className="flex gap-2">
          <Link
            to="/seller/products/bulk"
            className="rounded-full border border-pink/30 px-4 py-2 font-body text-sm font-bold text-pink"
          >
            Bulk upload (CSV)
          </Link>
          <Link to="/seller/products/new" className="rounded-full bg-pink px-4 py-2 font-body text-sm font-bold text-white">
            + Add Product
          </Link>
        </div>
      </div>

      {selected.size > 0 && (
        <div className="mb-3 flex items-center justify-between rounded-card border border-pink/30 bg-pink/5 px-4 py-2.5">
          <span className="font-body text-sm font-semibold text-ink">{selected.size} selected</span>
          <div className="flex gap-2">
            <button onClick={() => setSelected(new Set())} className="rounded-full px-3 py-1.5 font-body text-xs font-bold text-muted hover:text-ink">
              Clear
            </button>
            <button
              onClick={() => setConfirmBulk(true)}
              className="flex items-center gap-1.5 rounded-full bg-pink px-4 py-1.5 font-body text-xs font-bold text-white"
            >
              <Trash2 size={13} /> Request deletion
            </button>
          </div>
        </div>
      )}

      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your products..."
            className="w-full rounded-full border border-border bg-white py-2 pl-9 pr-3 font-body text-sm text-ink placeholder:text-muted focus:border-ink focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-1.5 rounded-full border border-border bg-white p-1">
          {(["all", "approved", "pending", "needs_revision", "rejected"] as StatusFilter[]).map((f) => (
            <button
              key={f}
              onClick={() => setStatusFilter(f)}
              className={`rounded-full px-3 py-1.5 font-body text-xs font-bold capitalize transition-colors ${
                statusFilter === f ? "bg-ink text-white" : "text-muted hover:text-ink"
              }`}
            >
              {f === "all" ? "All" : f.replace("_", " ")}
            </button>
          ))}
        </div>
      </div>

      {products.length === 0 ? (
        <div className="rounded-card border border-border bg-white p-8 text-center">
          <p className="font-body text-muted">
            {query || statusFilter !== "all" ? "No products match your search." : "No products yet. Add your first product!"}
          </p>
        </div>
      ) : (
        <>
          <div className="hidden grid-cols-[1fr_120px_140px_140px_40px] gap-3 px-3 pb-2 sm:grid">
            <SortHeader label="Title" sortKey="title" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
            <SortHeader label="Price" sortKey="sale_price" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
            <SortHeader label="Stock" sortKey="stock_remaining" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
            <span className="font-body text-[11px] font-bold uppercase tracking-wide text-muted">Status</span>
            <span />
          </div>

          <label className="mb-2 flex w-fit cursor-pointer items-center gap-2 px-1 font-body text-xs font-semibold text-muted">
            <input type="checkbox" checked={allSelected} onChange={toggleAll} className="h-4 w-4 accent-pink" />
            Select all on this page
          </label>

          <div className="space-y-2">
            {products.map((p) => (
              <div key={p.id} className="flex items-start gap-3 rounded-card border border-border bg-white p-3">
                <input
                  type="checkbox"
                  aria-label={`Select ${p.title}`}
                  checked={selected.has(p.id)}
                  onChange={() => toggleOne(p.id)}
                  className="mt-6 h-4 w-4 shrink-0 accent-pink"
                />
                <div className="min-w-0 flex-1">
                <Link
                  to={`/seller/products/${p.id}/edit`}
                  className="grid grid-cols-[auto_1fr_auto] items-center gap-3 sm:grid-cols-[1fr_120px_140px_140px_40px]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <img
                      src={p.product_images?.[0]?.url || "https://placehold.co/80x100"}
                      alt={p.title}
                      className="h-16 w-12 shrink-0 rounded-md object-cover"
                    />
                    <p className="min-w-0 truncate font-body text-sm font-semibold text-ink">{p.title}</p>
                  </div>
                  <span className="hidden font-body text-sm text-ink sm:block">{inr(p.sale_price)}</span>
                  <span className="hidden sm:block">
                    <StockCell stock={p.stock_remaining} />
                  </span>
                  <span className="hidden sm:block">
                    <StatusBadge status={p.approval_status} />
                  </span>
                  <span className="hidden justify-self-end sm:block">
                    <RowMenu product={p} onDelete={setPendingDelete} />
                  </span>
                </Link>

                {/* Mobile-only summary row, since the grid above collapses columns */}
                <div className="mt-2 flex items-center justify-between sm:hidden">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-body text-xs text-muted">{inr(p.sale_price)}</span>
                    <StockCell stock={p.stock_remaining} />
                    <StatusBadge status={p.approval_status} />
                  </div>
                  <RowMenu product={p} onDelete={setPendingDelete} />
                </div>

                {(p.approval_status === "rejected" || p.approval_status === "needs_revision") && p.admin_notes && (
                  <div className="mt-2 flex items-start gap-2 rounded-md bg-pink/5 px-3 py-2">
                    <AlertCircle size={14} className="mt-0.5 shrink-0 text-pink" />
                    <p className="font-body text-xs text-ink">
                      <span className="font-semibold">
                        {p.approval_status === "rejected" ? "Rejected: " : "Needs changes: "}
                      </span>
                      {p.admin_notes}
                    </p>
                  </div>
                )}
                </div>
              </div>
            ))}
          </div>

          <SellerPagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
        </>
      )}

      <ConfirmModal
        isOpen={confirmBulk}
        title={`Request deletion of ${selected.size} products?`}
        message="An admin has to approve this. The products stay live until they do; once approved they are permanently removed."
        confirmLabel="Send request"
        danger
        onConfirm={confirmBulkDelete}
        onCancel={() => setConfirmBulk(false)}
      />

      <ConfirmModal
        isOpen={!!pendingDelete}
        title="Request removal?"
        message={pendingDelete ? `"${pendingDelete.title}" stays live until an admin approves its removal. Once approved it is permanently removed.` : ""}
        confirmLabel="Send request"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
