import { Outlet, NavLink, useNavigate, useLocation } from "react-router-dom";
import { LayoutDashboard, Package, ShoppingBag, Wallet, Settings, LogOut, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { supabase } from "../../lib/supabaseClient";
import Logo from "../../components/Logo";

const NAV_ITEMS = [
  { to: "/seller", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/seller/products", label: "Products", icon: Package },
  { to: "/seller/orders", label: "Orders", icon: ShoppingBag },
  { to: "/seller/earnings", label: "Earnings", icon: Wallet },
  { to: "/seller/settings", label: "Settings", icon: Settings },
];

function isNavActive(pathname: string, item: (typeof NAV_ITEMS)[number]) {
  return item.end ? pathname === item.to : pathname.startsWith(item.to);
}

function SellerMenu({ businessName, onLogout }: { businessName: string; onLogout: () => void }) {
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

  const initial = businessName ? businessName[0].toUpperCase() : "S";

  return (
    <div className="relative ml-auto" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 hover:bg-panel"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink font-body text-xs font-bold text-white">
          {initial}
        </span>
        <span className="hidden max-w-[160px] truncate font-body text-sm text-ink sm:inline">{businessName}</span>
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

export default function SellerLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const [seller, setSeller] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get("/seller/me")
      .then((res) => setSeller(res.data))
      .catch(() => navigate("/seller/register"))
      .finally(() => setLoading(false));
  }, [navigate]);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    navigate("/");
  };

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-pink border-t-transparent" />
      </div>
    );
  }

  if (!seller) return null;

  const activeItem = NAV_ITEMS.find((i) => isNavActive(location.pathname, i));

  return (
    <div className="flex min-h-screen bg-panel">
      {/* Sidebar — same light ERP-style treatment as the admin console
          (white, bordered, left-border accent on the active item), so
          the two portals read as one product. */}
      <aside className="hidden w-64 flex-col border-r border-border bg-white md:flex">
        <div className="px-5 py-4">
          <Logo dark iconClassName="h-7 w-auto" textClassName="text-base" />
          <p className="mt-0.5 truncate font-body text-[10px] font-semibold uppercase tracking-widest text-muted">
            {seller.business_name}
          </p>
        </div>
        <nav className="flex-1 px-3 py-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = isNavActive(location.pathname, item);
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={`mb-0.5 flex items-center gap-2.5 border-l-[3px] py-2 pl-[9px] pr-3 font-body text-sm font-medium transition-colors ${
                  isActive
                    ? "border-pink bg-pink/5 text-ink font-semibold"
                    : "border-transparent text-muted hover:bg-panel hover:text-ink"
                }`}
              >
                <Icon size={17} strokeWidth={2} />
                {item.label}
              </NavLink>
            );
          })}
        </nav>
        <div className="border-t border-border p-3">
          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 font-body text-sm font-medium text-muted hover:bg-panel hover:text-ink"
          >
            <LogOut size={17} strokeWidth={2} />
            Log out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Desktop header: breadcrumb + account menu, mirroring admin */}
        <header className="sticky top-0 z-30 hidden h-16 shrink-0 items-center gap-3 border-b border-border bg-white px-6 md:flex">
          <div className="flex items-center gap-1.5 font-body text-sm">
            <span className="text-muted">Seller</span>
            <ChevronRight size={14} className="text-border" />
            <span className="font-semibold text-ink">{activeItem?.label ?? "Dashboard"}</span>
          </div>
          <SellerMenu businessName={seller.business_name} onLogout={handleLogout} />
        </header>

        {/* Mobile header */}
        <header className="flex items-center justify-between border-b border-border bg-white px-4 py-3 md:hidden">
          <Logo dark iconClassName="h-6 w-auto" textClassName="text-sm" />
          <p className="font-body text-xs text-muted">{seller.business_name}</p>
        </header>

        {/* Mobile bottom nav */}
        <nav className="fixed bottom-0 left-0 right-0 z-50 border-t border-border bg-white md:hidden">
          <div className="flex items-center justify-around py-2">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = isNavActive(location.pathname, item);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={`flex flex-col items-center gap-0.5 px-3 py-1 ${isActive ? "text-pink" : "text-muted"}`}
                >
                  <Icon size={20} />
                  <span className="font-body text-[10px]">{item.label}</span>
                </NavLink>
              );
            })}
          </div>
        </nav>

        <main className="flex-1 p-4 pb-20 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
