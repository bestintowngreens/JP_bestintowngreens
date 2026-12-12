import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, NavLink, useMatch, useNavigate, useSearchParams } from "react-router-dom";
import { useCart } from "../hooks/useCart";
import { useAuth } from "../context/AuthContext";
import { useLocation } from "../context/LocationContext";
import { useCountdown } from "../hooks/useCountdown";
import { api, searchProducts } from "../lib/api";
import MegaMenu from "./MegaMenu";
import LocationModal from "./LocationModal";
import { Search, MapPin, Shield, Store, Heart, Zap, ChevronDown, CalendarDays } from "lucide-react";

const SECONDARY_LINKS = [
  { label: "Vegetables", href: "/category/vegetables" },
  { label: "Fruits", href: "/category/fruits" },
  { label: "Groceries", href: "/category/groceries" },
  { label: "Snacks", href: "/category/snacks" },
  { label: "Mom's Best", href: "/category/moms-best" },
];

interface SearchResult {
  id: string;
  slug: string;
  title: string;
  sale_price: number;
  product_images?: { url: string; is_primary?: boolean }[];
}

export default function StickyTopNav() {
  const { itemCount, items } = useCart();
  const { user, isAdmin, isSeller, isLoggedIn } = useAuth();
  const { location } = useLocation();
  const navigate = useNavigate();

  const cartTotal = items.reduce((sum, i) => sum + i.products.sale_price * i.quantity, 0);

  // BUGFIX: the Flash Deals bar (both the mobile strip and the desktop
  // ribbon further down) used to render unconditionally on every page,
  // regardless of whether any flash deal actually existed — and the
  // desktop version had a HARDCODED countdown ("02h : 45m : 18s") that
  // never actually counted down at all, on every single page load. Both
  // are real problems: showing false urgency/scarcity to every visitor
  // whether or not it's true erodes trust the first time someone notices
  // the clock never moves or clicks through to an empty deals page.
  // Fetched once here from a small dedicated endpoint (GET
  // /products/flash-deals) rather than the old approach of pulling 500
  // full product rows into a global context on every app load (storefront
  // AND admin) just to answer this one yes/no question.
  interface FlashDeal { id: string; slug: string; mrp: number; sale_price: number; flash_deal_ends_at: string }
  const [activeFlashDeals, setActiveFlashDeals] = useState<FlashDeal[]>([]);
  useEffect(() => {
    api
      .get<FlashDeal[]>("/products/flash-deals")
      .then((res) => setActiveFlashDeals(res.data || []))
      .catch(() => setActiveFlashDeals([]));
  }, []);
  const hasActiveFlashDeals = activeFlashDeals.length > 0;
  // The soonest-expiring active deal is what the bar counts down to —
  // matches how Amazon's "Today's Deals" bar behaves: it's counting down
  // to when the CURRENT batch of deals closes, not an arbitrary time.
  const soonestDealEndsAt = hasActiveFlashDeals
    ? activeFlashDeals.reduce(
        (earliest, p) => (new Date(p.flash_deal_ends_at!) < new Date(earliest) ? p.flash_deal_ends_at! : earliest),
        activeFlashDeals[0].flash_deal_ends_at!
      )
    : undefined;
  const dealCountdown = useCountdown(soonestDealEndsAt);
  const pad = (n: number) => n.toString().padStart(2, "0");
  // Same fix, same reasoning: "Up to 60% Off" was a hardcoded claim
  // independent of what the actual active deals offer. Computing the
  // real max keeps the bar honest instead of just moving the fake-number
  // problem from the countdown to the discount text.
  const maxDealDiscountPct = hasActiveFlashDeals
    ? Math.max(
        ...activeFlashDeals.map((p) => Math.round(((p.mrp - p.sale_price) / p.mrp) * 100))
      )
    : 0;

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const lastScrollY = useRef(0);

  const searchRef = useRef<HTMLFormElement>(null);
  const mobileSearchRef = useRef<HTMLFormElement>(null);

  // On /search the header input mirrors the URL's q, so the box always shows
  // what the results page is for.
  const onSearchPage = useMatch("/search") !== null;
  const [searchParams] = useSearchParams();
  const urlQuery = searchParams.get("q") ?? "";
  useEffect(() => {
    if (onSearchPage) setQuery(urlQuery);
  }, [onSearchPage, urlQuery]);

  // Scroll hide/show
  useEffect(() => {
    const handleScroll = () => {
      const currentY = window.scrollY;
      if (currentY > lastScrollY.current && currentY > 80) {
        setHidden(true);
      } else {
        setHidden(false);
      }
      lastScrollY.current = currentY;
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!searchRef.current?.contains(target) && !mobileSearchRef.current?.contains(target)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  // Real backend search (see GET /api/products/search + supabase/006_product_search.sql)
  // replacing what used to be a client-side .includes() filter over a
  // single 500-item page fetched once on load — that missed most of the
  // catalog and did nothing sensible with multi-word queries or typos.
  // Debounced so we're not firing a request on every keystroke.
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      return;
    }
    const handle = setTimeout(() => {
      searchProducts(trimmed, 8)
        .then((data) => setResults((data.items || []) as SearchResult[]))
        .catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(handle);
  }, [query]);

  const goToProduct = (slug: string) => {
    setQuery("");
    setSearchOpen(false);
    navigate(`/product/${slug}`);
  };

  // Enter in the input (native form submit) or a tap on the search icon both
  // land here. Full results live on /search; the dropdown is only a shortcut.
  const submitSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = query.trim();
    setSearchOpen(false);
    if (!trimmed) return;
    (document.activeElement as HTMLElement | null)?.blur();
    navigate(`/search?q=${encodeURIComponent(trimmed)}`);
  };

  const accountHref = isLoggedIn ? "/account" : "/login";
  const locationDisplay = location?.display || "Select location";

  const searchResultsDropdown = searchOpen && results.length > 0 && (
    <div className="absolute left-0 right-0 top-full z-50 mt-2 max-h-96 overflow-y-auto rounded-xl border border-brand-line bg-white p-2 shadow-xl">
      {results.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => goToProduct(p.slug)}
          className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-brand-page"
        >
          <img
            src={p.product_images?.[0]?.url || "https://placehold.co/60x80"}
            alt=""
            className="h-10 w-10 rounded-md bg-brand-page object-cover"
          />
          <div className="min-w-0">
            <p className="truncate font-body text-sm text-brand-ink">{p.title}</p>
            <p className="font-body text-xs text-muted">₹{p.sale_price}</p>
          </div>
        </button>
      ))}
      <Link
        to={`/search?q=${encodeURIComponent(query.trim())}`}
        onClick={() => {
          setSearchOpen(false);
          setQuery(query.trim());
        }}
        className="mt-1 block rounded-lg px-2 py-2 text-center font-body text-sm font-semibold text-brand-green hover:bg-brand-page"
      >
        See all results for &lsquo;{query.trim()}&rsquo;
      </Link>
    </div>
  );

  return (
    <>
      <header
        className={`sticky top-0 z-40 bg-brand-yellow transition-transform duration-300 ${
          hidden ? "-translate-y-full" : "translate-y-0"
        }`}
      >
        {/* ========== MOBILE LAYOUT ========== */}
        <div className="px-4 pb-2.5 pt-2.5 md:hidden">
          <div className="flex items-center gap-1.5">
            <Link to="/" className="flex min-w-0 flex-1 items-center gap-2" aria-label="JP's Best in Town, home">
              <img src="/brand-mark.svg" alt="" width={32} height={32} className="h-8 w-8 shrink-0" />
              <span className="truncate font-display text-[17px] font-extrabold leading-tight text-brand-ink">
                JP&apos;s Best in Town
              </span>
            </Link>

            {isAdmin && (
              <Link to="/admin" className="flex items-center gap-1 rounded-full bg-brand-ink px-2 py-0.5 font-body text-[10px] font-bold text-white">
                <Shield size={10} />
                Admin
              </Link>
            )}

            {isSeller && (
              <Link to="/seller" className="flex items-center gap-1 rounded-full bg-brand-ink px-2 py-0.5 font-body text-[10px] font-bold text-white">
                <Store size={10} />
                Seller
              </Link>
            )}

            <Link to={accountHref} aria-label="Account" className="flex h-10 w-10 items-center justify-center rounded-full text-brand-ink hover:bg-black/5">
              <AccountIcon />
            </Link>

            <Link
              to="/cart"
              aria-label={`Cart, ${itemCount} ${itemCount === 1 ? "item" : "items"}`}
              className="relative flex h-10 w-10 items-center justify-center rounded-full text-brand-ink hover:bg-black/5"
            >
              <BagIcon />
              {itemCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute right-0 top-0 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-green px-1 font-body text-[10px] font-bold text-white"
                >
                  {itemCount}
                </span>
              )}
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setLocationModalOpen(true)}
            className="mt-0.5 flex max-w-full items-center gap-1 text-left font-body text-xs text-brand-ink/80"
          >
            <MapPin size={12} className="shrink-0" aria-hidden="true" />
            <span className="shrink-0">Delivering to</span>
            <span className="truncate font-bold text-brand-ink">{locationDisplay}</span>
            <ChevronDown size={12} className="shrink-0" aria-hidden="true" />
          </button>

          <form ref={mobileSearchRef} role="search" onSubmit={submitSearch} className="relative mt-2">
            <label htmlFor="storefront-search-mobile" className="sr-only">Search products</label>
            <button
              type="submit"
              aria-label="Search"
              className="absolute left-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted"
            >
              <Search size={16} aria-hidden="true" />
            </button>
            <input
              id="storefront-search-mobile"
              type="search"
              enterKeyHint="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setSearchOpen(true)}
              placeholder="Search for vegetables, fruits, snacks…"
              className="h-10 w-full rounded-full bg-white pl-10 pr-4 font-body text-sm text-brand-ink shadow-sm outline-none placeholder:text-muted focus:ring-2 focus:ring-brand-green"
            />
            {searchResultsDropdown}
          </form>

          {/* Flash deals ribbon: only rendered when a flash deal is genuinely active. */}
          {hasActiveFlashDeals && (
            <Link
              to="/collection/flash-deals"
              className="mt-2.5 flex items-center justify-between rounded-lg bg-brand-green px-3 py-2 font-body text-white"
            >
              <span className="flex items-center gap-1.5 text-xs font-bold">
                <Zap size={13} aria-hidden="true" />
                Flash deals up to {maxDealDiscountPct}% off
              </span>
              <span className="text-xs font-bold">Shop now →</span>
            </Link>
          )}
        </div>

        {/* ========== DESKTOP LAYOUT ========== */}
        <div className="hidden md:block">
          <div className="px-6">
            <div className="mx-auto flex h-[72px] max-w-7xl items-center gap-6">
              <Link to="/" className="flex shrink-0 items-center gap-2.5" aria-label="JP's Best in Town, home">
                <img src="/brand-mark.svg" alt="" width={40} height={40} className="h-10 w-10 shrink-0" />
                <span className="font-display text-xl font-extrabold leading-tight text-brand-ink">
                  JP&apos;s Best in Town
                </span>
              </Link>

              <button
                type="button"
                onClick={() => setLocationModalOpen(true)}
                className="hidden shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-left font-body text-brand-ink/80 hover:bg-black/5 lg:flex"
              >
                <MapPin size={15} aria-hidden="true" />
                <span className="flex flex-col leading-tight">
                  <span className="text-xs">Delivering to</span>
                  <span className="max-w-[180px] truncate text-sm font-bold text-brand-ink">{locationDisplay}</span>
                </span>
              </button>

              <form ref={searchRef} role="search" onSubmit={submitSearch} className="relative min-w-0 flex-1 max-w-2xl">
                <label htmlFor="storefront-search-desktop" className="sr-only">Search products</label>
                <button
                  type="submit"
                  aria-label="Search"
                  className="absolute left-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-brand-green"
                >
                  <Search size={16} aria-hidden="true" />
                </button>
                <input
                  id="storefront-search-desktop"
                  type="search"
                  enterKeyHint="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onFocus={() => setSearchOpen(true)}
                  placeholder="Search for vegetables, fruits, snacks…"
                  className="h-11 w-full rounded-full bg-white pl-11 pr-4 font-body text-sm text-brand-ink shadow-sm outline-none placeholder:text-muted focus:ring-2 focus:ring-brand-green"
                />
                {searchResultsDropdown}
              </form>

              <div className="ml-auto flex shrink-0 items-center gap-5">
                {isAdmin && (
                  <Link to="/admin" className="flex items-center gap-1 rounded-full bg-brand-ink px-2.5 py-1 font-body text-xs font-bold text-white">
                    <Shield size={12} />
                    Admin
                  </Link>
                )}

                {isSeller && (
                  <Link to="/seller" className="flex items-center gap-1 rounded-full bg-brand-ink px-2.5 py-1 font-body text-xs font-bold text-white">
                    <Store size={12} />
                    Seller
                  </Link>
                )}

                <Link to="/wishlist" className="flex flex-col items-center gap-0.5 text-brand-ink" aria-label="Wishlist">
                  <Heart size={20} strokeWidth={1.8} aria-hidden="true" />
                  <span className="font-body text-[11px] font-semibold">Wishlist</span>
                </Link>

                <Link to={accountHref} className="flex flex-col items-center gap-0.5 text-brand-ink" aria-label="Account">
                  <AccountIcon />
                  <span className="font-body text-[11px] font-semibold">
                    {isLoggedIn ? user?.email?.split("@")[0] : "Account"}
                  </span>
                </Link>

                <Link
                  to="/cart"
                  aria-label={`Cart, ${itemCount} ${itemCount === 1 ? "item" : "items"}`}
                  className="flex items-center gap-2 rounded-xl bg-brand-green px-3.5 py-2 text-white"
                >
                  <span className="relative">
                    <BagIcon />
                    {itemCount > 0 && (
                      <span
                        aria-hidden="true"
                        className="absolute -right-2 -top-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-yellow px-1 font-body text-[10px] font-bold text-brand-ink"
                      >
                        {itemCount}
                      </span>
                    )}
                  </span>
                  <span className="flex flex-col items-start leading-tight">
                    <span className="font-body text-[11px] font-medium">{itemCount} {itemCount === 1 ? "item" : "items"}</span>
                    <span className="font-body text-sm font-bold">₹{cartTotal.toFixed(0)}</span>
                  </span>
                </Link>
              </div>
            </div>
          </div>

          {/* category bar */}
          <div className="border-t border-brand-line bg-white">
            <div className="mx-auto flex max-w-7xl items-center gap-6 px-6 py-2.5">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                className="flex shrink-0 items-center gap-1.5 border-r border-brand-line pr-6 font-body text-sm font-semibold text-brand-ink"
              >
                <MenuIcon />
                All categories
              </button>

              <div className="flex flex-1 items-center gap-6 overflow-x-auto scrollbar-hide">
                {SECONDARY_LINKS.map((link) => (
                  <NavLink
                    key={link.href}
                    to={link.href}
                    className={({ isActive }) =>
                      `shrink-0 font-body text-sm font-semibold transition-colors ${
                        isActive ? "text-brand-green" : "text-brand-ink/75 hover:text-brand-green"
                      }`
                    }
                  >
                    {link.label}
                  </NavLink>
                ))}
              </div>

              <Link
                to="/collection/flash-deals"
                className="flex shrink-0 items-center gap-1.5 font-body text-sm font-semibold text-brand-green"
              >
                <Zap size={14} aria-hidden="true" />
                Flash deals
              </Link>
            </div>
          </div>

          {/* flash deals ribbon: only when a real flash deal is active; countdown is live. */}
          {hasActiveFlashDeals && (
            <Link
              to="/collection/flash-deals"
              className="flex items-center bg-brand-green px-6 py-2.5 text-white"
            >
              <div className="mx-auto flex w-full max-w-7xl items-center gap-4">
                <span className="flex items-center gap-2 font-body text-[13px] font-bold">
                  <Zap size={14} aria-hidden="true" />
                  Flash deals, limited time
                </span>
                <span className="rounded bg-white/15 px-2 py-0.5 font-mono text-xs font-semibold">
                  {pad(dealCountdown.hours)}h : {pad(dealCountdown.minutes)}m : {pad(dealCountdown.seconds)}s
                </span>
                <span className="ml-auto font-body text-sm font-bold">
                  Up to {maxDealDiscountPct}% off
                </span>
                <span className="rounded-full bg-brand-yellow px-4 py-1.5 font-body text-xs font-bold text-brand-ink">
                  Shop now →
                </span>
              </div>
            </Link>
          )}
        </div>

        {menuOpen && <MegaMenu onClose={() => setMenuOpen(false)} />}
      </header>

      {/* Delivery promise: scrolls with the page (not sticky) so it never crowds the header. */}
      <div className="border-b border-brand-line bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap gap-2 px-4 py-2 md:px-6">
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-brand-page px-3 py-1 font-body text-xs font-semibold text-brand-ink">
            <Zap size={12} className="text-brand-green" aria-hidden="true" />
            Express request · within 4 hrs
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-brand-page px-3 py-1 font-body text-xs font-semibold text-brand-ink">
            <CalendarDays size={12} className="text-brand-green" aria-hidden="true" />
            Same-day &amp; scheduled slots
          </span>
        </div>
      </div>

      <LocationModal isOpen={locationModalOpen} onClose={() => setLocationModalOpen(false)} />
    </>
  );
}

function MenuIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

function AccountIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-4 3.5-7 8-7s8 3 8 7" />
    </svg>
  );
}

function BagIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="9" cy="21" r="1.5" />
      <circle cx="18" cy="21" r="1.5" />
      <path d="M2.5 3h2l2.3 12.4a2 2 0 0 0 2 1.6h8.4a2 2 0 0 0 2-1.6L21 7H5.5" />
    </svg>
  );
}
