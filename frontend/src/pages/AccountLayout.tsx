import { Outlet, NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  User, Package, Heart, RotateCcw, HelpCircle, Truck, FileText,
  ShieldCheck, Info, Star, Briefcase, LogOut, ChevronRight
} from "lucide-react";

const PRIMARY_NAV = [
  { to: "/account", label: "Profile", icon: User },
  { to: "/orders", label: "Orders", icon: Package },
  { to: "/wishlist", label: "Wishlist", icon: Heart },
  { to: "/returns", label: "Returns", icon: RotateCcw },
];

const HELP_LINKS = [
  { to: "/faqs", label: "FAQs", icon: HelpCircle },
  { to: "/shipping", label: "Shipping Policy", icon: Truck },
  { to: "/terms", label: "Terms & Conditions", icon: FileText },
  { to: "/privacy", label: "Privacy Policy", icon: ShieldCheck },
  { to: "/about", label: "About JP's Best in Town", icon: Info },
];

export default function AccountLayout() {
  const navigate = useNavigate();
  const { isAdmin, isSeller, logout } = useAuth();

  const handleLogout = async () => {
    await logout();
    navigate("/");
  };

  return (
    <div className="mx-auto max-w-6xl px-0 py-0 md:flex md:gap-8 md:px-4 md:py-8">
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 md:block">
        <div className="sticky top-24">
          <nav className="border border-border bg-white">
            {PRIMARY_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end
                className={({ isActive }) =>
                  `flex items-center gap-3 border-b border-border px-4 py-3 font-body text-sm transition-colors last:border-b-0 ${
                    isActive ? "bg-pink text-white font-semibold" : "text-ink hover:bg-panel"
                  }`
                }
              >
                <item.icon size={16} />
                {item.label}
              </NavLink>
            ))}
          </nav>

          {(isAdmin || isSeller) && (
            <div className="mt-4 space-y-2">
              {isAdmin && (
                <NavLink
                  to="/admin"
                  className="flex items-center justify-between border border-navy/20 bg-navy/5 px-3 py-2.5 transition-colors hover:bg-navy/10"
                >
                  <span className="flex items-center gap-2 font-body text-xs font-semibold text-navy">
                    <Star size={13} fill="currentColor" /> Admin Panel
                  </span>
                  <ChevronRight size={14} className="text-navy/50" />
                </NavLink>
              )}
              {isSeller && (
                <NavLink
                  to="/seller"
                  className="flex items-center justify-between border border-teal/20 bg-teal/5 px-3 py-2.5 transition-colors hover:bg-teal/10"
                >
                  <span className="flex items-center gap-2 font-body text-xs font-semibold text-teal">
                    <Briefcase size={13} /> Seller Dashboard
                  </span>
                  <ChevronRight size={14} className="text-teal/50" />
                </NavLink>
              )}
            </div>
          )}

          <div className="mt-4 border border-border bg-white">
            <p className="border-b border-border px-4 py-2 font-body text-[10px] font-bold uppercase tracking-wide text-muted">
              Help &amp; Policies
            </p>
            {HELP_LINKS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className="flex items-center gap-2.5 border-b border-border px-4 py-2.5 font-body text-xs text-ink transition-colors last:border-b-0 hover:bg-panel"
              >
                <item.icon size={13} className="text-muted" />
                {item.label}
              </NavLink>
            ))}
          </div>

          <button
            onClick={handleLogout}
            className="mt-4 flex w-full items-center justify-center gap-2 border border-pink/30 bg-pink/5 py-2.5 font-body text-xs font-bold text-pink transition-colors hover:bg-pink/10"
          >
            <LogOut size={14} />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile tab strip — kept separate from the global bottom nav
          (StickyTopNav's MobileBottomNav already covers Home/Cart/Account
          site-wide) so this only handles switching between account
          sub-sections, not primary site navigation. */}
      <div className="border-b border-border bg-white md:hidden">
        <div className="flex gap-1 overflow-x-auto px-3 py-2.5">
          {PRIMARY_NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end
              className={({ isActive }) =>
                `flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 font-body text-xs font-semibold transition-colors ${
                  isActive ? "bg-pink text-white" : "bg-panel text-muted"
                }`
              }
            >
              <item.icon size={13} />
              {item.label}
            </NavLink>
          ))}
        </div>
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1">
        <Outlet />
      </div>
    </div>
  );
}
