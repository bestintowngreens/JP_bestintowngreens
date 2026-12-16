import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Layers, LifeBuoy, Megaphone, Percent, Zap } from "lucide-react";
import {
  LayoutDashboard,
  Package,
  ShoppingBag,
  Users,
  Store,
  RotateCcw,
  Wallet,
  Menu,
  X,
  LogOut,
  ChevronRight,
  ClipboardCheck,
  FolderTree,
  MapPin,
  Clock,
} from "lucide-react";
import { supabase } from "../../lib/supabaseClient";
import { useAuth } from "../../context/AuthContext";
import { api } from "../../lib/api";
import { adminApi } from "../../lib/adminApi";
import Logo from "../../components/Logo";
import { ToastProvider } from "../../components/admin/Toast";

// Grouped to match the target information architecture (Overview / Catalog /
// Commerce / Operations / CRM / Marketing / System). Only groups with at
// least one real, working route are rendered — CRM/Marketing/System aren't
// built yet, so they're left out entirely rather than showing dead links.
// Add their arrays here once those pages exist; nothing else needs to change.
const NAV_GROUPS: { label: string; items: { label: string; href: string; icon: typeof LayoutDashboard; end?: boolean }[] }[] = [
  {
    label: "Overview",
    items: [{ label: "Dashboard", href: "/admin", icon: LayoutDashboard, end: true }],
  },
  {
    label: "Catalog",
    items: [
      { label: "Products", href: "/admin/products", icon: Package },
      { label: "Quick add", href: "/admin/products/quick-add", icon: Zap },
      { label: "Product Requests", href: "/admin/products/requests", icon: ClipboardCheck },
      { label: "Categories", href: "/admin/categories", icon: FolderTree },
      { label: "Delivery Areas", href: "/admin/delivery-areas", icon: MapPin },
      { label: "Support", href: "/admin/support", icon: LifeBuoy },
      { label: "Banners", href: "/admin/promotions", icon: Megaphone },
      { label: "Combos", href: "/admin/combos", icon: Layers },
    { label: "Pricing", href: "/admin/pricing", icon: Percent },
      { label: "Delivery Slots", href: "/admin/delivery-slots", icon: Clock },
    ],
  },
  {
    label: "Commerce",
    items: [
      { label: "Orders", href: "/admin/orders", icon: ShoppingBag },
      { label: "Customers", href: "/admin/customers", icon: Users },
      { label: "Sellers", href: "/admin/sellers", icon: Store },
    ],
  },
  {
    label: "Operations",
    items: [
      { label: "Returns", href: "/admin/returns", icon: RotateCcw },
      { label: "Payouts", href: "/admin/payouts", icon: Wallet },
    ],
  },
];

// Longest matching href wins, across the whole nav — not just "first in
// the array" (react-router's own NavLink prefix-match would otherwise
// highlight "/admin/products" for a request on "/admin/products/requests"
// too, since the shorter path is technically still a prefix).
function findActiveHref(pathname: string): string | null {
  let best: string | null = null;
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      const matches = item.end ? pathname === item.href : pathname.startsWith(item.href);
      if (matches && (!best || item.href.length > best.length)) best = item.href;
    }
  }
  return best;
}

function NavItems({
  onNavigate,
  badgeCounts,
  activeHref,
}: {
  onNavigate?: () => void;
  badgeCounts?: Record<string, number>;
  activeHref: string | null;
}) {
  return (
    <nav className="flex-1 overflow-y-auto px-3 py-4">
      {NAV_GROUPS.map((group) => (
        <div key={group.label} className="mb-5">
          <p className="mb-1.5 px-3 font-body text-[11px] font-bold uppercase tracking-wider text-muted">
            {group.label}
          </p>
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const badge = badgeCounts?.[item.href];
              const isActive = item.href === activeHref;
              return (
                <NavLink
                  key={item.href}
                  to={item.href}
                  onClick={onNavigate}
                  className={`flex items-center gap-2.5 border-l-[3px] py-2 pl-[9px] pr-3 font-body text-sm font-medium transition-colors ${
                    isActive
                      ? "border-pink bg-pink/5 text-ink font-semibold"
                      : "border-transparent text-muted hover:bg-panel hover:text-ink"
                  }`}
                >
                  <item.icon size={17} strokeWidth={2} />
                  <span className="flex-1">{item.label}</span>
                  {!!badge && (
                    <span className="rounded-full bg-pink px-1.5 py-0.5 font-body text-[10px] font-bold leading-none text-white">
                      {badge}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

// Real check against the backend's existing /api/health endpoint — it only
// confirms the API process is up and reachable (see backend/app/main.py),
// not the database/payments/storage individually, so the label says "API"
// rather than implying a fuller health check that doesn't exist yet.
function SystemStatus() {
  const [status, setStatus] = useState<"checking" | "ok" | "down">("checking");

  useEffect(() => {
    let cancelled = false;
    const check = () => {
      api
        .get("/health")
        .then(() => !cancelled && setStatus("ok"))
        .catch(() => !cancelled && setStatus("down"));
    };
    check();
    const interval = setInterval(check, 60_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const dotColor = status === "ok" ? "bg-teal" : status === "down" ? "bg-pink" : "bg-border";
  const label = status === "ok" ? "API operational" : status === "down" ? "API unreachable" : "Checking...";

  return (
    <div className="flex items-center gap-2 px-3 py-2 font-body text-xs text-muted">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />
      {label}
    </div>
  );
}

// Shows the group/page label for whichever nav item's href is currently
// the active one (see findActiveHref above for how ties are broken).
function useActiveBreadcrumb(pathname: string) {
  const activeHref = findActiveHref(pathname);
  for (const group of NAV_GROUPS) {
    const item = group.items.find((i) => i.href === activeHref);
    if (item) return { group: group.label, page: item.label };
  }
  return { group: "Overview", page: "Dashboard" };
}

function UserMenu({ email, onLogout }: { email?: string | null; onLogout: () => void }) {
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

  const initial = email ? email[0].toUpperCase() : "A";

  return (
    <div className="relative ml-auto" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 hover:bg-panel"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink font-body text-xs font-bold text-white">
          {initial}
        </span>
        <span className="hidden max-w-[160px] truncate font-body text-sm text-ink sm:inline">{email}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-20 w-44 overflow-hidden rounded-lg border border-border bg-white py-1 shadow-lg">
          <button
            onClick={onLogout}
            className="flex w-full items-center gap-2 px-3 py-2 font-body text-sm text-ink hover:bg-panel"
          >
            <LogOut size={14} />
            Log out
          </button>
        </div>
      )}
    </div>
  );
}

export default function AdminShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  const breadcrumb = useActiveBreadcrumb(location.pathname);

  // Powers the "Product Requests" sidebar badge. Re-checked whenever the
  // route changes so approving/rejecting a request updates the count
  // right after navigating back out of that page, without a polling loop.
  useEffect(() => {
    adminApi
      .get<{ id: string }[]>("/admin/sellers/products/pending")
      .then((res) => setPendingRequestCount(res.data.length))
      .catch(() => {});
  }, [location.pathname]);

  // Close the drawer on route change, so navigating from a mobile menu item
  // doesn't leave the overlay open behind the new page.
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  // Escape closes the drawer; body scroll is locked while it's open so the
  // page behind it can't scroll underneath the overlay.
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = "";
    };
  }, [mobileOpen]);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    navigate("/");
  };

  return (
    <ToastProvider>
    <div className="flex min-h-screen bg-panel">
      {mobileOpen && (
        <button
          aria-label="Close menu"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-72 transform flex-col border-r border-border bg-white transition-transform duration-200 ease-in-out lg:sticky lg:top-0 lg:z-auto lg:h-screen lg:w-64 lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between px-4 py-4">
          <div>
            <Logo dark iconClassName="h-7 w-auto" textClassName="text-base" />
            <p className="mt-0.5 font-body text-[10px] font-semibold uppercase tracking-widest text-muted">
              Marketplace Console
            </p>
          </div>
          <button
            aria-label="Close menu"
            onClick={() => setMobileOpen(false)}
            className="text-muted hover:text-ink lg:hidden"
          >
            <X size={20} />
          </button>
        </div>

        <NavItems
          badgeCounts={{ "/admin/products/requests": pendingRequestCount }}
          activeHref={findActiveHref(location.pathname)}
        />

        <div className="border-t border-border px-1 py-2">
          <SystemStatus />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b border-border bg-white px-4">
          <button
            aria-label="Open menu"
            onClick={() => setMobileOpen(true)}
            className="shrink-0 text-ink lg:hidden"
          >
            <Menu size={22} />
          </button>

          <div className="flex min-w-0 items-center gap-1.5 truncate font-body text-sm">
            <span className="shrink-0 text-muted">{breadcrumb.group}</span>
            <ChevronRight size={14} className="shrink-0 text-border" />
            <span className="truncate font-semibold text-ink">{breadcrumb.page}</span>
          </div>

          <UserMenu email={user?.email} onLogout={handleLogout} />
        </header>

        <main className="min-w-0 flex-1">
          <div className="admin-shell-content mx-auto w-full max-w-[1600px] px-4 py-6 md:px-6 md:py-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
    </ToastProvider>
  );
}
