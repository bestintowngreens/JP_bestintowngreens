import { inr } from "../../lib/format";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import BrandedLoader from "../../components/BrandedLoader";
import AdminPagination from "../../components/admin/AdminPagination";
import EmptyState from "../../components/admin/EmptyState";
import { Users } from "lucide-react";
import { adminApi } from "../../lib/adminApi";

interface Customer {
  id: string;
  customer_code: string | null;
  full_name: string | null;
  phone: string | null;
  gender: string | null;
  role: string;
  created_at: string;
  email: string;
  order_count: number;
  total_spent: number;
}

interface PaginatedCustomers {
  items: Customer[];
  total: number;
  page: number;
  page_size: number;
}

const PAGE_SIZE = 20;

export default function AdminCustomers() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  // Paginated server-side now — this used to load every registered
  // customer AND every order ever placed, on every visit, just to render
  // a page of rows. See backend/app/routers/admin.py.
  useEffect(() => {
    setLoading(true);
    adminApi.get<PaginatedCustomers>("/admin/customers", { params: { page, page_size: PAGE_SIZE } }).then((res) => {
      setCustomers(res.data.items);
      setTotal(res.data.total);
      setLoading(false);
    });
  }, [page]);

  if (loading) return <BrandedLoader label="Loading customers..." />;

  return (
    <div className="mx-auto max-w-[1800px]">
      <h1 className="mb-6 font-display text-2xl font-bold text-ink">Customers ({total})</h1>

      {customers.length === 0 ? (
        <EmptyState icon={Users} title="No customers yet." description="Registered customers will show up here." />
      ) : (
        <>
          {/* Card list — small screens. A 6-column table needs sideways scrolling
              on a phone, so below sm we stack each customer as a card instead. */}
          <div className="space-y-2.5 sm:hidden">
            {customers.map((c) => (
              <Link
                to={`/admin/customers/${c.id}`}
                key={c.id}
                className="block rounded-card border border-border bg-white p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 truncate font-body text-sm font-semibold text-ink">
                    {c.full_name || "—"}
                  </p>
                  <p className="shrink-0 font-body text-xs text-muted">
                    Joined {new Date(c.created_at).toLocaleDateString()}
                  </p>
                </div>
                {c.customer_code && <p className="font-body text-[11px] font-semibold text-teal">{c.customer_code}</p>}
                <p className="mt-0.5 truncate font-body text-xs text-muted">{c.email}</p>
                {c.phone && <p className="font-body text-xs text-muted">{c.phone}</p>}
                <div className="mt-2 flex items-center gap-4 border-t border-border pt-2">
                  <p className="font-body text-xs text-muted">
                    Orders: <span className="font-semibold text-ink">{c.order_count}</span>
                  </p>
                  <p className="font-body text-xs text-muted">
                    Total spent: <span className="font-semibold text-ink">{inr(c.total_spent)}</span>
                  </p>
                </div>
              </Link>
            ))}
          </div>

          {/* Table — sm and up */}
          <div className="hidden overflow-x-auto rounded-card border border-border bg-white sm:block">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-border bg-panel">
                  <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Customer ID</th>
                  <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Name</th>
                  <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Email</th>
                  <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Phone</th>
                  <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Orders</th>
                  <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Total Spent</th>
                  <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Joined</th>
                  <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted"></th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id} className="border-b border-border last:border-0 hover:bg-panel/50">
                    <td className="px-4 py-2.5 font-body text-sm font-semibold text-teal">{c.customer_code || "—"}</td>
                    <td className="px-4 py-2.5 font-body text-sm text-ink">{c.full_name || "—"}</td>
                    <td className="px-4 py-2.5 font-body text-sm text-ink">{c.email}</td>
                    <td className="px-4 py-2.5 font-body text-sm text-muted">{c.phone || "—"}</td>
                    <td className="px-4 py-2.5 font-body text-sm text-ink">{c.order_count}</td>
                    <td className="px-4 py-2.5 font-body text-sm text-ink">{inr(c.total_spent)}</td>
                    <td className="px-4 py-2.5 font-body text-xs text-muted">
                      {new Date(c.created_at).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        to={`/admin/customers/${c.id}`}
                        className="font-body text-xs font-semibold text-teal hover:underline"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <AdminPagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
        </>
      )}
    </div>
  );
}
