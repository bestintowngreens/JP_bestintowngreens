import { NavLink, useLocation } from "react-router-dom";
import { Home, Grid3X3, ShoppingBag, User, Heart } from "lucide-react";
import { useCart } from "../hooks/useCart";
import { useAuth } from "../context/AuthContext";

const BASE_NAV_ITEMS = [
  { to: "/", label: "Home", icon: Home },
  { to: "/shop", label: "Shop", icon: Grid3X3 },
  { to: "/wishlist", label: "Wishlist", icon: Heart },
  { to: "/cart", label: "Cart", icon: ShoppingBag },
];

export default function MobileBottomNav() {
  const { itemCount } = useCart();
  const { isLoggedIn } = useAuth();
  const { pathname } = useLocation();

  const navItems = [
    ...BASE_NAV_ITEMS,
    { to: isLoggedIn ? "/account" : "/login", label: "Account", icon: User },
  ];

  return (
    <nav aria-label="Primary" className="fixed bottom-0 left-0 right-0 z-50 border-t border-brand-line bg-white md:hidden">
      <div className="flex items-center justify-around py-2">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isCart = item.to === "/cart";

          return (
            <NavLink
              key={item.label}
              to={item.to}
              className={({ isActive }) =>
                `relative flex min-w-[56px] flex-col items-center gap-0.5 px-2 py-1.5 transition-colors ${
                  // Shop is also "where you are" on every category page, not just /shop.
                  isActive || (item.to === "/shop" && pathname.startsWith("/category/")) ? "text-brand-green" : "text-muted"
                }`
              }
            >
              <div className="relative">
                <Icon size={24} strokeWidth={isCart ? 2.1 : 1.9} />
                {isCart && itemCount > 0 && (
                  <span className="absolute -right-2 -top-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-green px-1 font-body text-[9px] font-bold text-white">
                    {itemCount}
                  </span>
                )}
              </div>
              <span className="font-body text-[10.5px] font-semibold">{item.label}</span>
            </NavLink>
          );
        })}
      </div>
      <div className="h-[env(safe-area-inset-bottom)]" />
    </nav>
  );
}