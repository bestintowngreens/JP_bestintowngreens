import { inr } from "../../lib/format";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import BrandedLoader from "../../components/BrandedLoader";
import ConfirmModal from "../../components/ConfirmModal";
import AdminPagination from "../../components/admin/AdminPagination";
import EmptyState from "../../components/admin/EmptyState";
import { useToast } from "../../components/admin/Toast";
import { Link } from "react-router-dom";
import { Upload } from "lucide-react";
import { adminApi } from "../../lib/adminApi";
import { friendlyError } from "../../lib/errorMessage";
import {
  Search,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  MoreVertical,
  Pencil,
  Trash2,
  PackageSearch,
} from "lucide-react";

interface Product {
  id: string;
  title: string;
  slug: string;
  sale_price: number;
  stock_remaining: number;
  is_active: boolean;
  created_at: string;
  pack_size: string | null;
  unit_label: string | null;
}

interface PaginatedProducts {
  items: Product[];
  total: number;
  page: number;
  page_size: number;
}

type SortKey = "title" | "sale_price" | "stock_remaining" | "created_at";
type SortDir = "asc" | "desc";
type StatusFilter = "all" | "published" | "unpublished";

const PAGE_SIZE = 20;

// Below this many units left, stock gets a warning treatment so someone
// scanning the table can spot items about to sell out without reading
// every row.
const LOW_STOCK_THRESHOLD = 10;

function StockCell({ stock }: { stock: number }) {
  if (stock === 0) {
    return (
      <span className="inline-flex items-center gap-1.5 font-body text-sm font-semibold text-pink">
        <span className="h-1.5 w-1.5 rounded-full bg-pink" />
        Out of stock
      </span>
    );
  }
  if (stock < LOW_STOCK_THRESHOLD) {
    return (
      <span className="inline-flex items-center gap-1.5 font-body text-sm font-semibold text-amber-600">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        {stock} left
      </span>
    );
  }
  return <span className="font-body text-sm text-ink">{stock}</span>;
}

// Click the stock number to change it in place. Saves on Enter or when you click
// away; Escape cancels. Uses the same update route as the product form.
function EditableStockCell({ product, onSaved }: { product: Product; onSaved: (id: string, stock: number) => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const start = () => {
    setDraft(String(product.stock_remaining));
    setEditing(true);
  };

  const save = async () => {
    setEditing(false);
    const n = Number(draft);
    if (draft.trim() === "" || !Number.isInteger(n) || n < 0) {
      toast.error("Stock must be a whole number, 0 or more");
      return;
    }
    if (n === product.stock_remaining) return;
    setSaving(true);
    try {
      await adminApi.patch(`/admin/products/${product.id}`, { stock_remaining: n });
      onSaved(product.id, n);
      toast.success("Stock updated");
    } catch (err: any) {
      toast.error(friendlyError(err, "Couldn't update stock"));
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <input
        autoFocus
        type="number"
        min={0}
        inputMode="numeric"
        value={draft}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            setDraft(String(product.stock_remaining));
            (e.target as HTMLInputElement).blur();
          }
        }}
        className="w-24 rounded-md border border-ink/20 px-2 py-1 font-mono text-sm"
      />
    );
  }

  return (
    <button
      type="button"
      onClick={start}
      disabled={saving}
      title="Click to change stock"
      className="rounded-md px-1 -mx-1 text-left underline decoration-dotted underline-offset-4 hover:bg-ink/5 disabled:opacity-50"
    >
      <StockCell stock={product.stock_remaining} />
    </button>
  );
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
    <th className="px-4 py-2.5">
      <button
        onClick={() => onSort(sortKey)}
        className={`flex items-center gap-1 font-body text-xs font-bold uppercase tracking-wide transition-colors ${
          isActive ? "text-ink" : "text-muted hover:text-ink"
        }`}
      >
        {label}
        {isActive ? (
          dir === "asc" ? (
            <ChevronUp size={13} strokeWidth={2.5} />
          ) : (
            <ChevronDown size={13} strokeWidth={2.5} />
          )
        ) : (
          <ChevronsUpDown size={13} strokeWidth={2} className="text-border" />
        )}
      </button>
    </th>
  );
}

function RowActionsMenu({
  product,
  onDelete,
}: {
  product: Product;
  onDelete: (p: Product) => void;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, right: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // BUGFIX: the table wrapper below uses `overflow-x-auto`, and per the CSS
  // overflow spec, setting only overflow-x forces overflow-y to compute as
  // "auto" too — so this menu (previously `position: absolute` inside that
  // wrapper) was silently clipped whenever it spilled past the wrapper's
  // bottom edge. With a single product the table is barely taller than the
  // header + one row, so the dropdown had nowhere to draw and just vanished.
  // Rendering it through a portal with `position: fixed` coordinates taken
  // from the button's own bounding box takes it out of that clipped
  // ancestor entirely, so it always has room — and repositioning (instead
  // of only dismissing) on resize/scroll means dragging a side panel keeps
  // it attached to its button rather than making it disappear.
  const updatePosition = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setCoords({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
  };

  useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updatePosition);
    // `true` = capture phase, since scroll events don't bubble — this is
    // what lets it catch scrolling of the table's own overflow-x-auto
    // wrapper, not just the page.
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  return (
    <div className="flex justify-end">
      <button
        ref={buttonRef}
        aria-label={`Actions for ${product.title}`}
        onClick={() => setOpen((v) => !v)}
        className="rounded-md p-1.5 text-muted hover:bg-panel hover:text-ink"
      >
        <MoreVertical size={17} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            style={{ top: coords.top, right: coords.right }}
            className="fixed z-50 w-40 overflow-hidden rounded-lg border border-border bg-white py-1 shadow-lg"
          >
            <Link
              to={`/admin/products/${product.id}/edit`}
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
              Delete
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}

export default function AdminProducts() {
  const toast = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const updateStock = (id: string, stock: number) =>
    setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, stock_remaining: stock } : p)));
  const [priceUpdating, setPriceUpdating] = useState(false);
  const [pendingPriceFile, setPendingPriceFile] = useState<File | null>(null);
  const [priceResult, setPriceResult] = useState<{ updated: number; would_update: number; dry_run: boolean; errors?: { row: number; sku: string; message: string }[] } | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("published");
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [pendingDelete, setPendingDelete] = useState<Product | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmBulk, setConfirmBulk] = useState(false);

  // Search/sort/status filter and pagination all now happen server-side
  // (see backend/app/routers/admin.py) — this used to load every product
  // in the catalog and filter/sort the full array in the browser, which
  // gets slower (and heavier on the DB) with every product added. The
  // search box is debounced so typing doesn't fire a request per
  // keystroke.
  const load = () => {
    setLoading(true);
    adminApi
      .get<PaginatedProducts>("/admin/products", {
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
        setLoading(false);
      });
  };

  useEffect(() => {
    const t = setTimeout(load, query ? 300 : 0);

  return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, query, statusFilter, sortKey, sortDir]);

  // Any filter/search/sort change should snap back to page 1 — staying
  // on page 4 of a now-different result set is confusing, and might not
  // even exist anymore.
  useEffect(() => {
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, statusFilter, sortKey, sortDir]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const title = pendingDelete.title;
    try {
      await adminApi.delete(`/admin/products/${pendingDelete.id}`);
      setPendingDelete(null);
      toast.success(`"${title}" removed.`);
      load();
    } catch {
      toast.error("Couldn't delete that product — try again.");
    }
  };

  const toggleOne = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allSelected = products.length > 0 && products.every((p) => selected.has(p.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(products.map((p) => p.id)));

  const confirmBulkDelete = async () => {
    const ids = Array.from(selected);
    try {
      const res = await adminApi.post<{ deleted: number; archived: number; not_found: number; failed: number }>(
        "/admin/products/bulk-delete",
        { ids }
      );
      setConfirmBulk(false);
      const { deleted, archived, failed } = res.data;
      const parts = [`${deleted} deleted`];
      if (archived) parts.push(`${archived} unpublished instead (they have past orders)`);
      if (failed) parts.push(`${failed} failed`);
      toast.success(parts.join(", ") + ".");
      load();
    } catch {
      toast.error("Couldn't delete the selected products — try again.");
    }
  };

  const setSelectedPublished = async (active: boolean) => {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    const results = await Promise.allSettled(
      ids.map((id) => adminApi.patch(`/admin/products/${id}`, { is_active: active }))
    );
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const failed = results.length - ok;
    const verb = active ? "published" : "unpublished";
    if (failed === 0) toast.success(`${ok} product${ok === 1 ? "" : "s"} ${verb}.`);
    else toast.error(`${ok} ${verb}, ${failed} failed. Try the failed ones again.`);
    setSelected(new Set());
    load();
  };

  const togglePublish = async (p: Product) => {
    try {
      await adminApi.patch(`/admin/products/${p.id}`, { is_active: !p.is_active });
      toast.success(p.is_active ? `"${p.title}" unpublished.` : `"${p.title}" published.`);
      load();
    } catch {
      toast.error("Couldn't update that product — try again.");
    }
  };

  const uploadPrices = async (file: File, dryRun: boolean) => {
  setPriceUpdating(true);
  setPriceResult(null);
  if (dryRun) setPendingPriceFile(null);
  try {
    const form = new FormData();
    form.append("file", file);
    const res = await adminApi.post(`/admin/products/price-update?dry_run=${dryRun ? "true" : "false"}`, form);
    setPriceResult(res.data);
    if (dryRun) {
      setPendingPriceFile(file);
    } else {
      setPendingPriceFile(null);
      toast.success(`Updated ${res.data.updated} product price${res.data.updated === 1 ? "" : "s"}`);
      load();
    }
  } catch (err: any) {
    const detail = err?.response?.data?.detail;
    const errors = detail?.errors || [];
    setPendingPriceFile(null);
    setPriceResult({ updated: 0, would_update: 0, dry_run: dryRun, errors });
    toast.error(detail?.message || (typeof detail === "string" ? detail : "Couldn't update prices"));
  } finally {
    setPriceUpdating(false);
  }
  };

  return (
    <div className="mx-auto max-w-[1800px]">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-ink">Products ({total})</h1>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-white px-4 py-2 font-body text-sm font-semibold text-ink hover:bg-black/5">
            <Upload size={14} aria-hidden="true" />
            {priceUpdating ? "Updating prices..." : "Update prices (CSV)"}
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              disabled={priceUpdating}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) uploadPrices(file, true);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        <Link to="/admin/products/new" className="btn-gradient rounded-full px-5 py-2 font-body text-sm font-bold text-white">
          + Add Product
        </Link>
      </div>

      {priceResult && (
        <div className="mb-4 rounded-card border border-border bg-white p-4">
          {priceResult.errors && priceResult.errors.length > 0 ? (
            <>
              <p className="font-body text-sm font-semibold text-pink">Nothing was changed. Fix these rows and upload again:</p>
              <ul className="mt-2 max-h-48 list-disc space-y-1 overflow-y-auto pl-5 font-body text-xs text-ink">
                {priceResult.errors.map((e) => (
                  <li key={`${e.row}-${e.sku}-${e.message}`}>
                    Row {e.row}{e.sku ? ` (${e.sku})` : ""}: {e.message}
                  </li>
                ))}
              </ul>
            </>
          ) : priceResult.dry_run ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-body text-sm text-ink">
                Preview: {priceResult.would_update} product price{priceResult.would_update === 1 ? "" : "s"} will change. Nothing is saved yet.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPriceResult(null);
                    setPendingPriceFile(null);
                  }}
                  className="rounded-full border border-border px-4 py-1.5 font-body text-sm font-semibold text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!pendingPriceFile || priceUpdating}
                  onClick={() => pendingPriceFile && uploadPrices(pendingPriceFile, false)}
                  className="btn-gradient rounded-full px-4 py-1.5 font-body text-sm font-bold text-white disabled:opacity-60"
                >
                  Apply {priceResult.would_update} price change{priceResult.would_update === 1 ? "" : "s"}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search products..."
            className="w-full rounded-full border border-border bg-white py-2 pl-9 pr-3 font-body text-sm text-ink placeholder:text-muted focus:border-ink focus:outline-none"
          />
        </div>

        <div className="flex gap-1.5 rounded-full border border-border bg-white p-1">
          {(["all", "published", "unpublished"] as StatusFilter[]).map((option) => (
            <button
              key={option}
              onClick={() => setStatusFilter(option)}
              className={`rounded-full px-3 py-1.5 font-body text-xs font-bold capitalize transition-colors ${
                statusFilter === option ? "bg-ink text-white" : "text-muted hover:text-ink"
              }`}
            >
              {option}
            </button>
          ))}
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
              onClick={() => setSelectedPublished(true)}
              className="rounded-full bg-teal px-4 py-1.5 font-body text-xs font-bold text-white"
            >
              Publish selected
            </button>
            <button
              onClick={() => setSelectedPublished(false)}
              className="rounded-full border border-ink/20 px-4 py-1.5 font-body text-xs font-bold text-ink"
            >
              Unpublish selected
            </button>
            <button
              onClick={() => setConfirmBulk(true)}
              className="flex items-center gap-1.5 rounded-full bg-pink px-4 py-1.5 font-body text-xs font-bold text-white"
            >
              <Trash2 size={13} /> Delete selected
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <BrandedLoader label="Loading products..." />
      ) : products.length === 0 ? (
        query || statusFilter !== "all" ? (
          <EmptyState
            icon={Search}
            title="No products match your search."
            description="Try a different search term or clear the status filter."
          />
        ) : (
          <EmptyState
            icon={PackageSearch}
            title="No products yet."
            description="Your catalog is empty — add your first product to start selling."
            action={{ label: "+ Add Product", href: "/admin/products/new" }}
          />
        )
      ) : (
        <>
          {/* Card list — small screens. A wide table forces sideways scrolling on
              a phone, so below sm we swap to stacked cards with the same actions
              instead of shrinking table cells into unreadable tap targets. */}
          <div className="space-y-2.5 sm:hidden">
            {products.map((p) => (
              <div key={p.id} className="rounded-card border border-border bg-white p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <input
                    type="checkbox"
                    aria-label={`Select ${p.title}`}
                    checked={selected.has(p.id)}
                    onChange={() => toggleOne(p.id)}
                    className="mt-1 h-4 w-4 shrink-0 accent-pink"
                  />
                  <p className="min-w-0 flex-1 font-body text-sm font-semibold text-ink">{p.title}</p>
                  <RowActionsMenu product={p} onDelete={setPendingDelete} />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <span className="font-body text-sm font-semibold text-ink">{inr(p.sale_price)}</span>
                  <span className="font-body text-xs text-muted">{p.pack_size || p.unit_label || ""}</span>
                  <EditableStockCell product={p} onSaved={updateStock} />
                  <button
                    onClick={() => togglePublish(p)}
                    className={`rounded-full px-2.5 py-1 font-body text-xs font-bold ${
                      p.is_active ? "bg-teal/10 text-teal" : "bg-panel text-muted"
                    }`}
                  >
                    {p.is_active ? "Published" : "Unpublished"}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Table — sm and up */}
          <div className="hidden overflow-x-auto rounded-card border border-border bg-white sm:block">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-border bg-panel">
                  <th className="w-10 px-4 py-2.5">
                    <input type="checkbox" aria-label="Select all on this page" checked={allSelected} onChange={toggleAll} className="h-4 w-4 accent-pink" />
                  </th>
                  <SortHeader label="Title" sortKey="title" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                  <SortHeader label="Price" sortKey="sale_price" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                  <th className="px-4 py-2.5 font-body text-xs font-bold uppercase tracking-wide text-muted">Unit</th>
                  <SortHeader label="Stock" sortKey="stock_remaining" activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                  <th className="px-4 py-2.5 font-body text-xs font-bold uppercase tracking-wide text-muted">Status</th>
                  <th className="px-4 py-2.5 font-body text-xs font-bold uppercase tracking-wide text-muted text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id} className="border-b border-border last:border-0 hover:bg-panel/50">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${p.title}`}
                        checked={selected.has(p.id)}
                        onChange={() => toggleOne(p.id)}
                        className="h-4 w-4 accent-pink"
                      />
                    </td>
                    <td className="px-4 py-3 font-body text-sm text-ink">{p.title}</td>
                    <td className="px-4 py-3 font-body text-sm text-ink">{inr(p.sale_price)}</td>
                    <td className="px-4 py-3 font-body text-sm text-ink">{p.pack_size || p.unit_label || "—"}</td>
                    <td className="px-4 py-3">
                      <EditableStockCell product={p} onSaved={updateStock} />
                    </td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => togglePublish(p)}
                        className={`rounded-full px-2.5 py-1 font-body text-xs font-bold ${
                          p.is_active ? "bg-teal/10 text-teal" : "bg-panel text-muted"
                        }`}
                      >
                        {p.is_active ? "Published" : "Unpublished"}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <RowActionsMenu product={p} onDelete={setPendingDelete} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <AdminPagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
        </>
      )}

      <ConfirmModal
        isOpen={confirmBulk}
        title={`Delete ${selected.size} products?`}
        message="They will be permanently removed. Products that already have orders are unpublished instead so order history stays intact. This can't be undone."
        confirmLabel="Delete"
        danger
        onConfirm={confirmBulkDelete}
        onCancel={() => setConfirmBulk(false)}
      />

      <ConfirmModal
        isOpen={!!pendingDelete}
        title="Delete product?"
        message={pendingDelete ? `"${pendingDelete.title}" will be permanently removed. This can't be undone.` : ""}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
