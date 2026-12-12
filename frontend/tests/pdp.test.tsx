import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";

const apiGet = vi.fn();
vi.mock("../src/lib/api", () => ({ api: { get: (...a: any[]) => apiGet(...a), post: vi.fn() } }));
const addItem = vi.fn();
vi.mock("../src/hooks/useCart", () => ({ useCart: () => ({ addItem }) }));
vi.mock("../src/hooks/useWishlist", () => ({ useWishlist: () => ({ items: [], toggle: vi.fn() }) }));
let loggedIn = true;
vi.mock("../src/context/AuthContext", () => ({ useAuth: () => ({ isLoggedIn: loggedIn }) }));
vi.mock("../src/components/ProductReviews", () => ({ default: () => null }));
vi.mock("../src/components/ImageGallery", () => ({ default: () => null }));
vi.mock("../src/components/StructuredData", () => ({ default: () => null }));
vi.mock("../src/components/SEO", () => ({ default: () => null }));
vi.mock("../src/components/LoginModal", () => ({ default: ({ isOpen }: any) => (isOpen ? <div>login-modal-open</div> : null) }));
vi.mock("../src/components/StarRating", () => ({ default: () => null }));

import ProductDetail from "../src/pages/ProductDetail";
import { PendingActionProvider } from "../src/context/PendingActionContext";

// One sellable pack = one product row. "Tomatoes 1 kg" would be a separate row.
const productRow = {
  id: "p1", title: "Tomatoes", slug: "tomatoes-500-g", description: "", mrp: 60, sale_price: 49, stock_total: 20, stock_remaining: 10, stock_ratio: 0.5,
  dispatch_hours: 4, is_flash_deal: false, flash_deal_ends_at: null, seller_id: "s1", shipping_charge: 0,
  unit_label: "pack", pack_size: "500 g",
  product_images: [{ url: "http://img/1.jpg", is_primary: true, sort_order: 0 }],
  categories: { slug: "vegetables", name: "Vegetables" },
};

let landed: any;
const Probe = () => { landed = useLocation(); return <div>checkout-page</div>; };
const mount = () =>
  render(
    <MemoryRouter initialEntries={["/product/tomatoes-500-g"]}>
      <PendingActionProvider>
        <Routes>
          <Route path="/product/:slug" element={<ProductDetail />} />
          <Route path="/checkout" element={<Probe />} />
        </Routes>
      </PendingActionProvider>
    </MemoryRouter>
  );

beforeEach(() => { apiGet.mockReset(); addItem.mockReset(); sessionStorage.clear(); landed = undefined; loggedIn = true; apiGet.mockResolvedValue({ data: productRow }); });

describe("ProductDetail pack display", () => {
  it("shows the pack size and the price per pack", async () => {
    mount();
    await waitFor(() => expect(screen.getByText("Buy Now")).toBeTruthy());
    expect(screen.getByText("500 g")).toBeTruthy();
    expect(screen.getByText("₹49")).toBeTruthy();
  });
});

describe("ProductDetail Buy Now", () => {
  it("logged in: goes to checkout with this pack in router state and does NOT touch the bag", async () => {
    mount();
    await waitFor(() => expect(screen.getByText("Buy Now")).toBeTruthy());
    fireEvent.click(screen.getByText("Buy Now"));
    await waitFor(() => expect(screen.getByText("checkout-page")).toBeTruthy());
    expect(addItem).not.toHaveBeenCalled();
    const b = landed.state.buyNow;
    expect(b.product_id).toBe("p1");
    expect(b.quantity).toBe(1);
    expect(b.products).toMatchObject({ title: "Tomatoes", sale_price: 49, seller_id: "s1", shipping_charge: 0, pack_size: "500 g" });
    expect(b).not.toHaveProperty("variant_id");
  });

  it("logged out: opens login and stores a buy_now action that CARRIES the product", async () => {
    loggedIn = false;
    mount();
    await waitFor(() => expect(screen.getByText("Buy Now")).toBeTruthy());
    fireEvent.click(screen.getByText("Buy Now"));
    await waitFor(() => expect(screen.getByText("login-modal-open")).toBeTruthy());
    const stored = JSON.parse(sessionStorage.getItem("jp_best_in_town_pending_action")!);
    expect(stored.type).toBe("buy_now");
    expect(stored.item.product_id).toBe("p1");
    expect(stored.item).not.toHaveProperty("variant_id");
    expect(landed).toBeUndefined();
  });
});

describe("ProductDetail sticky buy bar (mobile)", () => {
  let fire: (intersecting: boolean) => void;
  beforeEach(() => {
    (Element.prototype as any).scrollIntoView = vi.fn();
    (globalThis as any).IntersectionObserver = class {
      constructor(cb: any) { fire = (isIntersecting: boolean) => cb([{ isIntersecting }]); }
      observe() {} disconnect() {} unobserve() {}
    };
  });

  it("appears only while the inline buttons are off screen (never a duplicate pair in view)", async () => {
    mount();
    await waitFor(() => expect(screen.getAllByText("Buy Now").length).toBe(1));
    const { act } = await import("@testing-library/react");
    act(() => fire(false));
    await waitFor(() => expect(screen.getAllByText("Buy Now").length).toBe(2));
    act(() => fire(true));
    await waitFor(() => expect(screen.getAllByText("Buy Now").length).toBe(1));
  });

  it("the sticky Buy Now goes straight to checkout with the pack", async () => {
    mount();
    await waitFor(() => expect(screen.getAllByText("Buy Now").length).toBe(1));
    const { act } = await import("@testing-library/react");
    act(() => fire(false));
    await waitFor(() => expect(screen.getAllByText("Buy Now").length).toBe(2));
    fireEvent.click(screen.getAllByText("Buy Now")[1]);
    await waitFor(() => expect(screen.getByText("checkout-page")).toBeTruthy());
    expect(landed.state.buyNow.product_id).toBe("p1");
    expect(addItem).not.toHaveBeenCalled();
  });
});
