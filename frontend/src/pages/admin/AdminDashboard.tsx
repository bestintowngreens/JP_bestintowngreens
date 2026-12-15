import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, ArrowDownRight } from "lucide-react";
import BrandedLoader from "../../components/BrandedLoader";
import { adminApi } from "../../lib/adminApi";

type RangeKey = "today" | "7d" | "30d" | "90d" | "12m";

const RANGE_OPTIONS: { key: RangeKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "7d", label: "7 Days" },
  { key: "30d", label: "30 Days" },
  { key: "90d", label: "90 Days" },
  { key: "12m", label: "12 Months" },
];

interface KpiValue {
  value: number;
  prev_value?: number;
  pct_change?: number | null;
  count?: number;
  new_this_period?: number;
  methodology?: string;
}

interface Dashboard {
  range: string;
  kpis: {
    gmv: KpiValue;
    platform_revenue: KpiValue;
    orders: KpiValue;
    active_sellers: KpiValue;
    customers: KpiValue;
    pending_payouts: KpiValue;
  };
  sales_trend: { date: string; revenue: number }[];
  status_breakdown: Record<string, number>;
  top_products: { product_id: string; title: string; qty_sold: number; revenue: number }[];
  top_sellers: { seller_id: string; business_name: string; orders: number; gmv: number; commission: number; avg_product_rating: number | null }[];
  recent_orders: { id: string; order_number: string | null; customer_name: string; seller: string; total: number; status: string; payment_status: string; created_at: string }[];
  marketplace_health: {
    orders_today: number;
    pending_fulfilment: number;
    returns_open: number;
    cancelled_orders_7d: number;
    failed_payments_7d: number;
    pending_payouts_count: number;
    low_stock_count: number;
    out_of_stock_count: number;
    pending_seller_verification: number;
    pending_product_requests: number;
  };
  low_stock: { title: string; slug: string; stock_remaining: number; stock_total: number }[];
  out_of_stock: { title: string; slug: string }[];
  coupon_stats: { code: string; times_used: number; usage_limit: number | null }[];
}

// Solid-fill colors for the dense recent-orders pill and the status
// breakdown bar chart (both need solid fills, not the light-tint style
// StatusBadge uses elsewhere). Values were previously bg-gold/bg-purple —
// both aliased to #141414 (near-black) in tailwind.config.js, so
// "paid"/"processing" rendered as indistinguishable dark segments. Same
// semantic language as StatusBadge (teal=success, amber=in-progress,
// blue=info, red=danger, gray=neutral), just as solid fills.
const STATUS_COLOR: Record<string, string> = {
  pending: "bg-gray-400",
  paid: "bg-teal",
  processing: "bg-amber-500",
  shipped: "bg-blue-500",
  delivered: "bg-green-500",
  cancelled: "bg-red-400",
  refunded: "bg-red-400",
};

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

export default function AdminDashboard() {
  const [range, setRange] = useState<RangeKey>("30d");
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    setData(null);
    setError(false);
    adminApi
      .get<Dashboard>("/admin/dashboard", { params: { range } })
      .then((res) => setData(res.data))
      .catch(() => setError(true));
  }, [range]);

  if (error) {
    return (
      <div className="py-16 text-center">
        <p className="font-body text-sm text-muted">Couldn't load the dashboard. Try refreshing.</p>
      </div>
    );
  }
  if (!data) return <BrandedLoader label="Loading dashboard..." />;

  // Chart columns below are h-full + items-end on purpose: a bar's percentage height
  // only resolves against a parent with a real height. With the old auto-height
  // columns every bar collapsed to 0px, so the sales chart was always an empty box.
  const maxRevenue = Math.max(...data.sales_trend.map((d) => d.revenue), 1);
  const totalStatusCount = Object.values(data.status_breakdown).reduce((a, b) => a + b, 0) || 1;

  return (
    <div className="mx-auto max-w-[1800px]">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-ink">Dashboard</h1>
        <div className="flex gap-1 overflow-x-auto rounded-full border border-border bg-white p-1">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              onClick={() => setRange(opt.key)}
              className={`shrink-0 rounded-full px-3 py-1.5 font-body text-xs font-semibold transition-colors ${
                range === opt.key ? "bg-ink text-white" : "text-muted hover:bg-panel"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Top-level KPIs */}
      <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="GMV" value={inr(data.kpis.gmv.value)} pctChange={data.kpis.gmv.pct_change} />
        <KpiCard
          label="Platform Revenue"
          value={inr(data.kpis.platform_revenue.value)}
          pctChange={data.kpis.platform_revenue.pct_change}
          sublabel="Accrued estimate"
        />
        <KpiCard label="Orders" value={data.kpis.orders.value} pctChange={data.kpis.orders.pct_change} />
        <KpiCard
          label="Active Sellers"
          value={data.kpis.active_sellers.value}
          sublabel={`+${data.kpis.active_sellers.new_this_period ?? 0} new this period`}
        />
        <KpiCard label="Customers" value={data.kpis.customers.value} pctChange={data.kpis.customers.pct_change} sublabel="Total registered" />
        <KpiCard
          label="Pending Payouts"
          value={inr(data.kpis.pending_payouts.value)}
          sublabel={`${data.kpis.pending_payouts.count ?? 0} sellers waiting`}
        />
      </div>

      {/* Marketplace health */}
      <section className="mb-8 rounded-card border border-border bg-white p-4">
        <h2 className="mb-3 font-body text-sm font-bold text-ink">Marketplace Health</h2>
        <p className="mb-3 -mt-2 font-body text-[11px] text-muted">Right now — not affected by the date range above.</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <HealthStat label="Orders today" value={data.marketplace_health.orders_today} />
          <HealthStat label="Pending fulfilment" value={data.marketplace_health.pending_fulfilment} href="/admin/orders" />
          <HealthStat label="Returns open" value={data.marketplace_health.returns_open} href="/admin/returns" alert={data.marketplace_health.returns_open > 0} />
          <HealthStat label="Cancelled (7d)" value={data.marketplace_health.cancelled_orders_7d} />
          <HealthStat label="Failed payments (7d)" value={data.marketplace_health.failed_payments_7d} alert={data.marketplace_health.failed_payments_7d > 0} />
          <HealthStat label="Pending payouts" value={data.marketplace_health.pending_payouts_count} href="/admin/payouts" />
          <HealthStat label="Low stock" value={data.marketplace_health.low_stock_count} href="/admin/products" />
          <HealthStat label="Out of stock" value={data.marketplace_health.out_of_stock_count} href="/admin/products" alert={data.marketplace_health.out_of_stock_count > 0} />
          <HealthStat label="Seller verification" value={data.marketplace_health.pending_seller_verification} href="/admin/sellers" />
          <HealthStat
            label="Product requests"
            value={data.marketplace_health.pending_product_requests}
            href="/admin/products/requests"
            alert={data.marketplace_health.pending_product_requests > 0}
          />
        </div>
      </section>

      {/* Sales trend */}
      <section className="mb-8 rounded-card border border-border bg-white p-4">
        <h2 className="mb-4 font-body text-sm font-bold text-ink">
          Sales — {RANGE_OPTIONS.find((r) => r.key === range)?.label}
        </h2>
        {data.sales_trend.length === 0 ? (
          <p className="font-body text-xs text-muted">No sales in this period.</p>
        ) : (
          <div className="flex h-32 items-end gap-1">
            {data.sales_trend.map((d) => (
              <div key={d.date} className="group relative flex h-full flex-1 items-end">
                <div
                  className="w-full rounded-t-sm bg-pink transition-all hover:bg-[#B81D31]"
                  style={{ height: `${Math.max((d.revenue / maxRevenue) * 100, 2)}%` }}
                />
                <div className="pointer-events-none absolute bottom-full left-1/2 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded bg-ink px-1.5 py-0.5 font-body text-[10px] text-white group-hover:block">
                  {inr(d.revenue)} · {d.date.slice(5)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="mb-8 grid gap-6 lg:grid-cols-2">
        {/* Top sellers */}
        <section className="rounded-card border border-border bg-white p-4">
          <h2 className="mb-3 font-body text-sm font-bold text-ink">Top Sellers</h2>
          {data.top_sellers.length === 0 ? (
            <p className="font-body text-xs text-muted">No seller sales in this period.</p>
          ) : (
            <div className="space-y-2">
              {data.top_sellers.map((s, i) => (
                <div key={s.seller_id} className="flex items-center justify-between font-body text-xs">
                  <span className="truncate text-ink">{i + 1}. {s.business_name}</span>
                  <span className="shrink-0 text-muted">
                    {inr(s.gmv)} GMV · {s.orders} orders
                    {s.avg_product_rating != null && ` · ★${s.avg_product_rating}`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Top products */}
        <section className="rounded-card border border-border bg-white p-4">
          <h2 className="mb-3 font-body text-sm font-bold text-ink">Top Products</h2>
          {data.top_products.length === 0 ? (
            <p className="font-body text-xs text-muted">No sales yet.</p>
          ) : (
            <div className="space-y-2">
              {data.top_products.map((p, i) => (
                <div key={p.product_id} className="flex items-center justify-between font-body text-xs">
                  <span className="truncate text-ink">{i + 1}. {p.title}</span>
                  <span className="shrink-0 text-muted">{p.qty_sold} sold · {inr(p.revenue)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Recent orders */}
      <section className="mb-8 rounded-card border border-border bg-white p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-body text-sm font-bold text-ink">Recent Orders</h2>
          <Link to="/admin/orders" className="font-body text-xs font-semibold text-pink">View all</Link>
        </div>
        {data.recent_orders.length === 0 ? (
          <p className="font-body text-xs text-muted">No orders yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-body text-xs">
              <thead>
                <tr className="text-muted">
                  <th className="pb-2 pr-3 font-semibold">Order #</th>
                  <th className="pb-2 pr-3 font-semibold">Customer</th>
                  <th className="pb-2 pr-3 font-semibold">Seller</th>
                  <th className="pb-2 pr-3 font-semibold">Amount</th>
                  <th className="pb-2 pr-3 font-semibold">Status</th>
                  <th className="pb-2 font-semibold">Date</th>
                </tr>
              </thead>
              <tbody>
                {data.recent_orders.map((o) => (
                  <tr key={o.id} className="border-t border-border">
                    <td className="py-2 pr-3 font-semibold text-ink">{o.order_number || "—"}</td>
                    <td className="py-2 pr-3 text-ink">{o.customer_name}</td>
                    <td className="py-2 pr-3 text-muted">{o.seller}</td>
                    <td className="py-2 pr-3 font-semibold text-ink">{inr(o.total)}</td>
                    <td className="py-2 pr-3">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold capitalize text-white ${STATUS_COLOR[o.status] || "bg-muted"}`}>
                        {o.status}
                      </span>
                    </td>
                    <td className="py-2 text-muted">{new Date(o.created_at).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="mb-8 grid gap-6 sm:grid-cols-2">
        {/* Order status breakdown */}
        <section className="rounded-card border border-border bg-white p-4">
          <h2 className="mb-3 font-body text-sm font-bold text-ink">Order Status</h2>
          <div className="space-y-2">
            {Object.entries(data.status_breakdown).map(([status, count]) => (
              <div key={status}>
                <div className="mb-0.5 flex justify-between font-body text-xs capitalize text-muted">
                  <span>{status}</span>
                  <span>{count}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-panel">
                  <div
                    className={`h-full ${STATUS_COLOR[status] || "bg-muted"}`}
                    style={{ width: `${(count / totalStatusCount) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Low stock alerts */}
        <section className="rounded-card border border-border bg-white p-4">
          <h2 className="mb-3 font-body text-sm font-bold text-ink">Low Stock Alerts</h2>
          {data.low_stock.length === 0 ? (
            <p className="font-body text-xs text-muted">Everything's well stocked.</p>
          ) : (
            <div className="space-y-2">
              {data.low_stock.map((p) => (
                <Link
                  key={p.slug}
                  to={`/product/${p.slug}`}
                  className="flex items-center justify-between font-body text-xs hover:underline"
                >
                  <span className="truncate text-ink">{p.title}</span>
                  <span className="shrink-0 font-semibold text-pink">{p.stock_remaining} left</span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Coupon performance */}
      <section className="mb-8 rounded-card border border-border bg-white p-4">
        <h2 className="mb-3 font-body text-sm font-bold text-ink">Coupon Performance</h2>
        {data.coupon_stats.length === 0 ? (
          <p className="font-body text-xs text-muted">No coupons yet.</p>
        ) : (
          <div className="space-y-2">
            {data.coupon_stats.map((c) => (
              <div key={c.code} className="flex items-center justify-between font-body text-xs">
                <span className="font-mono text-ink">{c.code}</span>
                <span className="text-muted">
                  {c.times_used} used{c.usage_limit ? ` / ${c.usage_limit}` : ""}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="flex flex-wrap gap-3">
        <Link to="/admin/products/new" className="btn-gradient rounded-full px-5 py-2.5 font-body text-sm font-bold text-white">
          + Add Product
        </Link>
        <Link to="/admin/orders" className="rounded-full border border-border px-5 py-2.5 font-body text-sm font-bold text-ink">
          Manage Orders
        </Link>
        <button
          onClick={() => downloadCsv("/admin/products/export.csv", "products.csv")}
          className="rounded-full border border-border px-5 py-2.5 font-body text-sm font-bold text-ink"
        >
          Export Products CSV
        </button>
        <button
          onClick={() => downloadCsv("/admin/orders/export.csv", "orders.csv")}
          className="rounded-full border border-border px-5 py-2.5 font-body text-sm font-bold text-ink"
        >
          Export Orders CSV
        </button>
      </div>
    </div>
  );
}

async function downloadCsv(path: string, filename: string) {
  const res = await adminApi.get(path, { responseType: "blob" });
  const url = window.URL.createObjectURL(new Blob([res.data]));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.URL.revokeObjectURL(url);
}

function KpiCard({
  label,
  value,
  pctChange,
  sublabel,
}: {
  label: string;
  value: string | number;
  pctChange?: number | null;
  sublabel?: string;
}) {
  return (
    <div className="rounded-card border border-border bg-white p-4">
      <p className="font-body text-xs text-muted">{label}</p>
      <p className="mt-1 font-display text-lg font-bold text-ink xl:text-xl">{value}</p>
      {pctChange != null ? (
        <p className={`mt-0.5 flex items-center gap-0.5 font-body text-[11px] font-semibold ${pctChange >= 0 ? "text-teal" : "text-pink"}`}>
          {pctChange >= 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
          {Math.abs(pctChange)}%
        </p>
      ) : sublabel ? (
        <p className="mt-0.5 font-body text-[11px] text-muted">{sublabel}</p>
      ) : null}
    </div>
  );
}

function HealthStat({
  label,
  value,
  href,
  alert,
}: {
  label: string;
  value: number;
  href?: string;
  alert?: boolean;
}) {
  const content = (
    <>
      <p className="font-body text-[11px] text-muted">{label}</p>
      <p className={`font-display text-lg font-bold ${alert ? "text-pink" : "text-ink"}`}>{value}</p>
    </>
  );
  if (href) {
    return (
      <Link to={href} className="rounded-card border border-border p-3 transition-colors hover:bg-panel">
        {content}
      </Link>
    );
  }
  return <div className="rounded-card border border-border p-3">{content}</div>;
}
