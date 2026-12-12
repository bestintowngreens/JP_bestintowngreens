import { inr } from "../../lib/format";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Package, ShoppingBag, Wallet, Clock, AlertTriangle } from "lucide-react";
import { api } from "../../lib/api";
import StatusBadge from "../../components/admin/StatusBadge";

interface AttentionProduct {
  id: string;
  title: string;
  stock_remaining: number;
  stock_total: number;
  approval_status: string;
  admin_notes: string | null;
  is_active: boolean;
}

interface DashboardStats {
  total_revenue: number;
  total_orders: number;
  total_products: number;
  pending_approvals: number;
  available_balance: number;
  pending_balance: number;
  low_stock_count: number;
  out_of_stock_count: number;
  needs_attention: AttentionProduct[];
}

export default function SellerDashboard() {
  const [stats, setStats] = useState<DashboardStats | null>(null);

  useEffect(() => {
    api.get<DashboardStats>("/seller/dashboard").then((res) => setStats(res.data));
  }, []);

  if (!stats) {
    return (
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-card bg-border" />
        ))}
      </div>
    );
  }

  const cards = [
    { label: "Total Revenue", value: inr(stats.total_revenue), icon: Wallet, color: "text-teal" },
    { label: "Total Orders", value: stats.total_orders, icon: ShoppingBag, color: "text-pink" },
    { label: "Products", value: stats.total_products, icon: Package, color: "text-amber-600" },
    { label: "Pending Approvals", value: stats.pending_approvals, icon: Clock, color: "text-navy" },
  ];

  const stockAlerts = stats.low_stock_count + stats.out_of_stock_count;

  return (
    <div>
      <h1 className="mb-6 font-display text-2xl font-bold text-ink">Dashboard</h1>

      <div className="mb-8 grid grid-cols-2 gap-4 md:grid-cols-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className="rounded-card border border-border bg-white p-4">
              <div className={`mb-2 ${card.color}`}>
                <Icon size={20} />
              </div>
              <p className="font-display text-xl font-bold text-ink">{card.value}</p>
              <p className="font-body text-xs text-muted">{card.label}</p>
            </div>
          );
        })}
      </div>

      {/* Stock health — mirrors the admin dashboard's marketplace-health
          panel, scoped down to just this seller's own catalog. */}
      {stockAlerts > 0 && (
        <Link
          to="/seller/products"
          className="mb-8 flex items-center gap-3 rounded-card border border-pink/20 bg-pink/5 p-4"
        >
          <AlertTriangle size={20} className="shrink-0 text-pink" />
          <div className="flex-1">
            <p className="font-body text-sm font-semibold text-ink">
              {stats.out_of_stock_count > 0 && `${stats.out_of_stock_count} out of stock`}
              {stats.out_of_stock_count > 0 && stats.low_stock_count > 0 && " · "}
              {stats.low_stock_count > 0 && `${stats.low_stock_count} running low`}
            </p>
            <p className="font-body text-xs text-muted">Restock soon to avoid missing sales.</p>
          </div>
        </Link>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-card border border-border bg-white p-4">
          <h2 className="mb-3 font-body text-sm font-bold text-ink">Earnings Overview</h2>
          <div className="space-y-3">
            <div className="flex justify-between">
              <span className="font-body text-sm text-muted">Available Balance</span>
              <span className="font-body text-sm font-bold text-teal">{inr(stats.available_balance)}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-body text-sm text-muted">Pending Balance</span>
              <span className="font-body text-sm font-bold text-amber-600">{inr(stats.pending_balance)}</span>
            </div>
          </div>
        </div>

        <div className="rounded-card border border-border bg-white p-4">
          <h2 className="mb-3 font-body text-sm font-bold text-ink">Quick Actions</h2>
          <div className="flex flex-wrap gap-2">
            <Link to="/seller/products/new" className="rounded-full bg-pink px-4 py-2 font-body text-xs font-bold text-white">
              + Add Product
            </Link>
            <Link to="/seller/orders" className="rounded-full border border-border px-4 py-2 font-body text-xs font-bold text-ink">
              View Orders
            </Link>
          </div>
        </div>
      </div>

      {/* Needs attention — rejected/needs-revision products, with the
          admin's actual reason surfaced so the seller knows what to fix
          without having to click into each product to find out. */}
      {stats.needs_attention.length > 0 && (
        <div className="mt-6 rounded-card border border-border bg-white p-4">
          <h2 className="mb-3 font-body text-sm font-bold text-ink">Needs your attention</h2>
          <div className="space-y-2">
            {stats.needs_attention.map((p) => (
              <Link
                key={p.id}
                to={`/seller/products/${p.id}/edit`}
                className="block rounded-md border border-border p-3 hover:border-pink/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 truncate font-body text-sm font-semibold text-ink">{p.title}</p>
                  <StatusBadge status={p.approval_status} />
                </div>
                <p className={`mt-1 font-body text-xs ${p.stock_remaining <= 0 ? "font-semibold text-pink" : "text-muted"}`}>
                  {p.stock_remaining <= 0 ? "Out of stock" : `${p.stock_remaining} of ${p.stock_total} left`}
                </p>
                {p.admin_notes && <p className="mt-1 font-body text-xs text-muted">{p.admin_notes}</p>}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
