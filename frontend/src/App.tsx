import InstallAppBanner from "./components/InstallAppBanner";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { CartProvider } from "./hooks/useCart";
import { WishlistProvider } from "./hooks/useWishlist";
import { AuthProvider } from "./context/AuthContext";
import { LocationProvider } from "./context/LocationContext";
import { PendingActionProvider } from "./context/PendingActionContext";
import { ToastProvider } from "./context/ToastContext";
import ProtectedRoute from "./components/ProtectedRoute";
import StickyTopNav from "./components/StickyTopNav";
import Footer from "./components/Footer";
import MobileBottomNav from "./components/MobileBottomNav";
import MobileCartBar from "./components/MobileCartBar";
import ScrollToTop from "./components/ScrollToTop";
import ProfileCompletionModal from "./components/ProfileCompletionModal";
import Home from "./pages/Home";
import Category from "./pages/Category";
import ProductDetail from "./pages/ProductDetail";
import ComboDetail from "./pages/ComboDetail";
import Combos from "./pages/Combos";
import CustomPack from "./pages/CustomPack";
import Cart from "./pages/Cart";
import Checkout from "./pages/Checkout";
import Login from "./pages/Login";
import Account from "./pages/Account";
import AccountLayout from "./pages/AccountLayout";
import Shop from "./pages/Shop";
import ResetPassword from "./pages/ResetPassword";
import Orders from "./pages/Orders";
import Search from "./pages/Search";
import NotFound from "./pages/NotFound";
import StaticInfoPage from "./pages/StaticInfoPage";
import Support from "./pages/Support";
import {
  termsContent,
  privacyContent,
  shippingContent,
  returnsContent,
  faqsContent,
  aboutContent,
  contactContent,
} from "./content/legalContent";
import AdminGate from "./pages/admin/AdminGate";
import AdminShell from "./pages/admin/AdminShell";
import AdminDashboard from "./pages/admin/AdminDashboard";
import AdminProductForm from "./pages/admin/AdminProductForm";
import ProductEditOverlay from "./pages/admin/ProductEditOverlay";
import AdminProducts from "./pages/admin/AdminProducts";
import AdminProductRequests from "./pages/admin/AdminProductRequests";
import AdminOrders from "./pages/admin/AdminOrders";
import AdminCustomers from "./pages/admin/AdminCustomers";
import AdminCustomerDetail from "./pages/admin/AdminCustomerDetail";
import AdminCategories from "./pages/admin/AdminCategories";
import AdminDeliveryAreas from "./pages/admin/AdminDeliveryAreas";
import AdminSupport from "./pages/admin/AdminSupport";
import AdminPromotions from "./pages/admin/AdminPromotions";
import AdminCombos from "./pages/admin/AdminCombos";
import AdminPricingSettings from "./pages/admin/AdminPricingSettings";
import AdminQuickAdd from "./pages/admin/AdminQuickAdd";
import AdminDeliverySlots from "./pages/admin/AdminDeliverySlots";
import AdminLogin from "./pages/admin/AdminLogin";
import Wishlist from "./pages/Wishlist";
import AdminSellers from "./pages/admin/AdminSellers";
import AdminReturns from "./pages/admin/AdminReturns";
import AdminPayouts from "./pages/admin/AdminPayouts";

// Seller Portal
import SellerRegister from "./pages/seller/SellerRegister";
import SellerThankYou from "./pages/seller/SellerThankYou";
import SellerLayout from "./pages/seller/SellerLayout";
import SellerDashboard from "./pages/seller/SellerDashboard";
import SellerProducts from "./pages/seller/SellerProducts";
import SellerProductForm from "./pages/seller/SellerProductForm";
import SellerProductBulkUpload from "./pages/seller/SellerProductBulkUpload";
import SellerOrders from "./pages/seller/SellerOrders";
import SellerEarnings from "./pages/seller/SellerEarnings";
import SellerSettings from "./pages/seller/SellerSettings";

export default function App() {
  const location = useLocation();
  // Anything under /admin (including /admin/login) or /seller gets its own
  // shell — neither should inherit StickyTopNav/Footer/MobileBottomNav or
  // the storefront's `max-w-lg` mobile-app container. That shared container
  // is exactly why the admin panel used to appear to "shrink" — a fixed
  // mobile-width wrapper meant for the storefront was silently capping the
  // admin dashboard's width too at some breakpoints/zoom levels. Splitting
  // the tree here removes that entirely rather than patching around it.
  // The seller portal used to sit inside StorefrontShell (so a seller
  // managing their catalog still saw the customer-facing header/footer/
  // bottom-nav around their dashboard) — moved out to the same isolated
  // pattern as admin, since it's a business console, not a storefront page.
  //
  // Provider nesting below is unchanged from before this split — AuthProvider
  // is genuinely needed by admin (AdminGate, AdminShell's user email/logout)
  // and by the seller portal (SellerLayout's own auth check). The
  // storefront-only providers (Cart/Wishlist/Location) stay mounted for
  // admin and seller too rather than restructuring that nesting here; they
  // just go unused there. A previous AllProductsProvider used to sit in this
  // same spot and DID do real work on every mount (fetching 500 full product
  // rows) regardless of route, including for admin — that's exactly the
  // trap this comment used to warn about, so it's been removed entirely
  // rather than left "unused." ProductDetail fetches by slug directly, so
  // nothing needs a global product cache.
  const isAdminRoute = location.pathname.startsWith("/admin");
  const isSellerRoute = location.pathname.startsWith("/seller");

  return (
    <ToastProvider>
      <AuthProvider>
        <PendingActionProvider>
          <LocationProvider>
            <CartProvider>
              <WishlistProvider>
                {isAdminRoute ? <AdminRoutes /> : isSellerRoute ? <SellerRoutes /> : <StorefrontShell />}
              </WishlistProvider>
            </CartProvider>
          </LocationProvider>
        </PendingActionProvider>
      </AuthProvider>
    </ToastProvider>
  );
}

function AdminRoutes() {
  return (
    <Routes>
      <Route path="/admin/login" element={<AdminLogin />} />
      <Route path="/admin" element={<AdminGate><AdminShell /></AdminGate>}>
        <Route index element={<AdminDashboard />} />
        <Route path="products" element={<AdminProducts />} />
        <Route path="products/requests" element={<AdminProductRequests />} />
        <Route path="categories" element={<AdminCategories />} />
        <Route path="delivery-areas" element={<AdminDeliveryAreas />} />
        <Route path="support" element={<AdminSupport />} />
        <Route path="promotions" element={<AdminPromotions />} />
        <Route path="combos" element={<AdminCombos />} />
        <Route path="pricing" element={<AdminPricingSettings />} />
        <Route path="delivery-slots" element={<AdminDeliverySlots />} />
        <Route path="products/quick-add" element={<AdminQuickAdd />} />
        <Route path="products/new" element={<AdminProductForm />} />
        <Route path="products/:id/edit" element={<ProductEditOverlay />} />
        <Route path="orders" element={<AdminOrders />} />
        <Route path="customers" element={<AdminCustomers />} />
        <Route path="customers/:id" element={<AdminCustomerDetail />} />
        <Route path="sellers" element={<AdminSellers />} />
        <Route path="returns" element={<AdminReturns />} />
        <Route path="payouts" element={<AdminPayouts />} />
        {/* Unmatched /admin/* sub-paths land on the dashboard rather than
            a blank tree — there's no admin-styled 404 yet (out of scope
            for the shell rework), but a silent blank screen is worse. */}
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Route>
    </Routes>
  );
}

// Isolated the same way AdminRoutes is — no StickyTopNav/Footer/
// MobileBottomNav and no storefront mobile-width wrapper. /seller/register
// and /seller/thank-you are part of this same isolated tree (not the
// storefront) since they're steps in the same seller-onboarding flow as
// everything else here, not customer-facing marketing pages.
function SellerRoutes() {
  return (
    <Routes>
      <Route path="/seller/register" element={<SellerRegister />} />
      <Route path="/seller/thank-you" element={<SellerThankYou />} />
      <Route path="/seller" element={<SellerLayout />}>
        <Route index element={<SellerDashboard />} />
        <Route path="products" element={<SellerProducts />} />
        <Route path="products/new" element={<SellerProductForm />} />
        <Route path="products/bulk" element={<SellerProductBulkUpload />} />
        <Route path="products/:id/edit" element={<SellerProductForm />} />
        <Route path="orders" element={<SellerOrders />} />
        <Route path="earnings" element={<SellerEarnings />} />
        <Route path="settings" element={<SellerSettings />} />
      </Route>
      {/* Unmatched /seller/* sub-paths land on the seller dashboard rather
          than a blank tree, same reasoning as admin's catch-all above. */}
      <Route path="*" element={<Navigate to="/seller" replace />} />
    </Routes>
  );
}

function StorefrontShell() {
  return (
    <>
  <StickyTopNav />
  <InstallAppBanner />
  {/* Storefront-only: an admin "request missing profile details" popup
      has no business appearing in the admin or seller shells. Mounted
      once here (not per-route) so it persists across in-app navigation
      instead of re-checking/re-rendering on every page. */}
  <ProfileCompletionModal />
  <main className="relative min-h-[60vh] pb-36 md:pb-0">
    <img
      src="/brand-mark.svg"
      alt=""
      aria-hidden="true"
      className="pointer-events-none fixed -right-24 top-40 z-0 w-[420px] opacity-[0.04] sm:w-[560px]"
    />
    <div className="relative z-10 max-w-lg mx-auto md:max-w-none">
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/shop" element={<Shop />} />
        <Route path="/category/:slug" element={<Category />} />
        <Route path="/product/:slug" element={<ProductDetail />} />
        <Route path="/combo/:id" element={<ComboDetail />} />
        <Route path="/combos" element={<Combos />} />
        <Route path="/build" element={<CustomPack />} />
        <Route path="/search" element={<Search />} />
        <Route path="/cart" element={<Cart />} />
        <Route path="/login" element={<Login />} />
        <Route path="/reset-password" element={<ResetPassword />} />

        {/* Pathless layout route: /account, /orders, /wishlist,
            and /checkout each keep their own top-level URL
            (nothing that already links to them needs to change),
            but share one sidebar via AccountLayout's <Outlet/> —
            same pattern SellerLayout uses in SellerRoutes above,
            gated once here instead of separate ProtectedRoute wrappers. */}
        <Route element={<ProtectedRoute><AccountLayout /></ProtectedRoute>}>
          <Route path="/account" element={<Account />} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/wishlist" element={<Wishlist />} />
        </Route>

        {/* Checkout stays behind login but sits OUTSIDE AccountLayout: the
            Profile/Orders/Wishlist sidebar and tabs only pull a shopper away
            from paying, and cost the order summary a third of the width. */}
        <Route path="/checkout" element={<ProtectedRoute><Checkout /></ProtectedRoute>} />

        <Route path="/returns" element={<StaticInfoPage {...returnsContent} />} />
        <Route path="/shipping" element={<StaticInfoPage {...shippingContent} />} />
        <Route path="/faqs" element={<StaticInfoPage {...faqsContent} />} />
        <Route path="/support" element={<Support />} />
        <Route path="/about" element={<StaticInfoPage {...aboutContent} />} />
        <Route path="/terms" element={<StaticInfoPage {...termsContent} />} />
        <Route path="/privacy" element={<StaticInfoPage {...privacyContent} />} />
        <Route path="/contact" element={<StaticInfoPage {...contactContent} />} />

        <Route path="*" element={<NotFound />} />
      </Routes>
    </div>
  </main>
  <div className="hidden md:block">
    <Footer />
  </div>
  <MobileCartBar />
  <MobileBottomNav />
    </>
  );
}