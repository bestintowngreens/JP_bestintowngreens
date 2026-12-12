import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, renderHook } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";

// ---- mocks -----------------------------------------------------------
const apiPost = vi.fn();
vi.mock("../src/lib/api", () => ({ api: { post: (...a: any[]) => apiPost(...a), get: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));

let cartState: any;
vi.mock("../src/hooks/useCart", () => ({ useCart: () => cartState }));

// supabase: addresses query + insert
let addressRows: any[] = [];
let addressLoadError: any = null;
const insertSpy = vi.fn();
vi.mock("../src/lib/supabaseClient", () => {
  const listResult = () => Promise.resolve({ data: addressLoadError ? null : addressRows, error: addressLoadError });
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
      from: () => ({
        select: () => ({ order: () => listResult(), ...{} }),
        insert: (row: any) => {
          insertSpy(row);
          return { select: () => ({ single: async () => ({ data: { id: `new-${insertSpy.mock.calls.length}`, ...row }, error: null }) }) };
        },
      }),
    },
  };
});

// light stand-ins for the components that hit the network / are irrelevant here
vi.mock("../src/components/PhoneInput", () => ({
  default: ({ value, onChange }: any) => <input aria-label="phone" value={value} onChange={(e) => onChange(e.target.value)} />,
  isPhoneIncomplete: (v: string) => v.length < 10,
}));
vi.mock("../src/components/LocationFields", () => ({
  default: ({ onChange }: any) => (
    <button onClick={() => onChange({ state: "KA", district: "Bengaluru", pincode: "560001" })}>fill-location</button>
  ),
}));

import Cart from "../src/pages/Cart";
import Checkout from "../src/pages/Checkout";
import { usePendingActionExecutor } from "../src/hooks/usePendingActionExecutor";
import { PendingActionProvider, usePendingAction } from "../src/context/PendingActionContext";

const product = (over: any = {}) => ({
  title: "Tomatoes", slug: "tomatoes-500-g", pack_size: "500 g", unit_label: "pack", sale_price: 1000, mrp: 1500, seller_id: "s1", shipping_charge: 50, product_images: [], ...over,
});
const bagLine = (over: any = {}) => ({ id: "c1", product_id: "p1", quantity: 2, products: product(), ...over });
const baseCart = (over: any = {}) => ({ items: [], itemCount: 0, loading: false, loadError: null, refresh: vi.fn(), updateQuantity: vi.fn(), removeItem: vi.fn(), addItem: vi.fn(), ...over });

const renderAt = (ui: any, entry: any = "/") => render(<MemoryRouter initialEntries={[entry]}>{ui}</MemoryRouter>);

beforeEach(() => {
  apiPost.mockReset(); insertSpy.mockReset(); sessionStorage.clear();
  addressRows = []; addressLoadError = null; cartState = baseCart();
  (window as any).Razorpay = undefined;
});

// ================= Cart =================
describe("Cart page states", () => {
  it("shows a loading view — NOT 'Your cart is empty' — while the first load is in flight", () => {
    cartState = baseCart({ loading: true });
    renderAt(<Cart />);
    expect(screen.getByText(/Loading your cart/)).toBeTruthy();
    expect(screen.queryByText(/Your cart is empty/)).toBeNull();
  });

  it("shows an error with Try again — NOT 'Your cart is empty' — when the load failed", () => {
    const refresh = vi.fn();
    cartState = baseCart({ loadError: "Boom", refresh });
    renderAt(<Cart />);
    expect(screen.getByText(/Couldn't load your cart/)).toBeTruthy();
    expect(screen.queryByText(/Your cart is empty/)).toBeNull();
    fireEvent.click(screen.getByText("Try again"));
    expect(refresh).toHaveBeenCalled();
  });

  it("shows the empty state only when genuinely empty", () => {
    renderAt(<Cart />);
    expect(screen.getByText(/Your cart is empty/)).toBeTruthy();
  });

  it("keeps showing lines during a background refresh (loading with items present)", () => {
    cartState = baseCart({ items: [bagLine()], itemCount: 2, loading: true });
    renderAt(<Cart />);
    expect(screen.getByText("Tomatoes")).toBeTruthy();
    expect(screen.queryByText(/Loading your cart/)).toBeNull();
  });

  it("includes shipping in the total and counts units, not lines", () => {
    cartState = baseCart({ items: [bagLine()], itemCount: 2 });
    renderAt(<Cart />);
    expect(screen.getByText("(2 items)")).toBeTruthy();
    expect(screen.getByText("₹2000")).toBeTruthy();       // subtotal 2 x 1000
    expect(screen.getByText("₹50")).toBeTruthy();         // shipping
    expect(screen.getByText("₹2050")).toBeTruthy();       // total
  });

  it("disables a line's buttons while its change is in flight (no lost increments)", async () => {
    let finish: () => void = () => {};
    const updateQuantity = vi.fn(() => new Promise<void>((r) => (finish = r)));
    cartState = baseCart({ items: [bagLine({ quantity: 2 })], itemCount: 2, updateQuantity });
    renderAt(<Cart />);
    const plus = screen.getByLabelText("Increase quantity of Tomatoes") as HTMLButtonElement;
    fireEvent.click(plus);
    fireEvent.click(plus); // second tap while first is pending
    expect(updateQuantity).toHaveBeenCalledTimes(1);
    expect(updateQuantity).toHaveBeenCalledWith("c1", 3);
    expect(plus.disabled).toBe(true);
    await act(async () => { finish(); });
    await waitFor(() => expect(plus.disabled).toBe(false));
  });

  it("a failing quantity change doesn't leave an unhandled rejection or a stuck button", async () => {
    const updateQuantity = vi.fn(() => Promise.reject(new Error("nope")));
    cartState = baseCart({ items: [bagLine()], itemCount: 2, updateQuantity });
    renderAt(<Cart />);
    const plus = screen.getByLabelText("Increase quantity of Tomatoes") as HTMLButtonElement;
    fireEvent.click(plus);
    await waitFor(() => expect(plus.disabled).toBe(false));
  });

  it("applies a coupon (Enter key works), shows the discount, and can remove it", async () => {
    apiPost.mockResolvedValue({ data: { discount: 200 } });
    cartState = baseCart({ items: [bagLine()], itemCount: 2 });
    renderAt(<Cart />);
    const input = screen.getByLabelText("Coupon code");
    fireEvent.change(input, { target: { value: "save" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByText("−₹200")).toBeTruthy());
    expect(screen.getByText("₹1850")).toBeTruthy(); // 2000 - 200 + 50
    fireEvent.click(screen.getByLabelText("Remove coupon SAVE"));
    await waitFor(() => expect(screen.queryByText("−₹200")).toBeNull());
    expect(screen.getByText("₹2050")).toBeTruthy();
  });

  it("Proceed to Checkout navigates without router-state coupon data", async () => {
    cartState = baseCart({ items: [bagLine()], itemCount: 2 });
    let seen: any;
    const Probe = () => { seen = useLocation(); return null; };
    renderAt(<><Routes><Route path="/" element={<Cart />} /><Route path="/checkout" element={<Probe />} /></Routes></>);
    fireEvent.click(screen.getByText("Proceed to Checkout"));
    await waitFor(() => expect(seen?.pathname).toBe("/checkout"));
    expect(seen.state).toBeNull();
  });
});

// ================= Checkout =================
const fillNewAddress = () => {
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Asha" } });
  fireEvent.change(screen.getByLabelText("phone"), { target: { value: "9876543210" } });
  fireEvent.change(screen.getByLabelText("Address line 1"), { target: { value: "12 MG Road" } });
  fireEvent.change(screen.getByLabelText("City"), { target: { value: "Bengaluru" } });
  fireEvent.click(screen.getByText("fill-location"));
};

const savedAddr = { id: "a1", full_name: "Asha", phone: "9876543210", line1: "12 MG Rd", line2: "", city: "B", state: "KA", pincode: "560001", country: "India", district: "B", is_default: true };

describe("Checkout", () => {
  it("bag mode: loading and error are not shown as an empty bag", async () => {
    cartState = baseCart({ loading: true });
    const { unmount } = renderAt(<Checkout />, "/checkout");
    expect(screen.getByText(/Loading your cart/)).toBeTruthy();
    expect(screen.queryByText(/Your cart is empty/)).toBeNull();
    unmount();
    cartState = baseCart({ loadError: "Boom" });
    renderAt(<Checkout />, "/checkout");
    expect(screen.getByText(/Couldn't load your cart/)).toBeTruthy();
    expect(screen.queryByText(/Your cart is empty/)).toBeNull();
  });

  it("address load failure shows the entry form plus a notice — never a blank card", async () => {
    addressLoadError = { message: "rls" };
    cartState = baseCart({ items: [bagLine()], itemCount: 2 });
    renderAt(<Checkout />, "/checkout");
    await waitFor(() => expect(screen.getByText(/couldn't load your saved addresses/i)).toBeTruthy());
    expect(screen.getByLabelText("Full name")).toBeTruthy();
    // and retry works
    addressLoadError = null; addressRows = [savedAddr];
    fireEvent.click(screen.getByText("Try again"));
    await waitFor(() => expect(screen.getByText(/Asha · 9876543210/)).toBeTruthy());
  });

  it("shows a loading line, not an empty card, while addresses load", () => {
    cartState = baseCart({ items: [bagLine()], itemCount: 2 });
    renderAt(<Checkout />, "/checkout");
    expect(screen.getByText(/Loading your saved addresses/)).toBeTruthy();
  });

  it("does not save the same new address again on every retry", async () => {
    cartState = baseCart({ items: [bagLine()], itemCount: 2 });
    apiPost.mockRejectedValue({ response: { data: { detail: "Insufficient stock" } } });
    renderAt(<Checkout />, "/checkout");
    await waitFor(() => expect(screen.getByLabelText("Full name")).toBeTruthy());
    fillNewAddress();
    fireEvent.click(screen.getByText(/^Pay ₹/));
    await waitFor(() => expect(screen.getByText("Insufficient stock")).toBeTruthy());
    expect(insertSpy).toHaveBeenCalledTimes(1);
    // retry: the address is now a saved one and gets reused
    fireEvent.click(screen.getByText(/^Pay ₹/));
    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(2));
    expect(insertSpy).toHaveBeenCalledTimes(1);
    expect(apiPost.mock.calls[1][1].address_id).toBe(apiPost.mock.calls[0][1].address_id);
  });

  it("sends only ids and quantities (no client-side prices, titles, discount or shipping)", async () => {
    addressRows = [savedAddr];
    cartState = baseCart({ items: [bagLine()], itemCount: 2 });
    apiPost.mockRejectedValue({ response: { data: { detail: "stop here" } } });
    renderAt(<Checkout />, "/checkout");
    await waitFor(() => expect(screen.getByText(/Asha · 9876543210/)).toBeTruthy());
    fireEvent.click(screen.getByText(/^Pay ₹/));
    await waitFor(() => expect(apiPost).toHaveBeenCalled());
    const [url, body] = apiPost.mock.calls[0];
    expect(url).toBe("/orders");
    expect(body).toEqual({
      address_id: "a1",
      items: [{ product_id: "p1", quantity: 2 }],
      coupon_code: null,
    });
  });

  it("BUY NOW: checks out only that product, leaves the bag alone, ignores the bag coupon", async () => {
    addressRows = [savedAddr];
    sessionStorage.setItem("jp_best_in_town_coupon", "BAGCOUPON");
    cartState = baseCart({ items: [bagLine({ id: "c9", product_id: "other" })], itemCount: 2 });
    apiPost.mockRejectedValue({ response: { data: { detail: "stop here" } } });
    const buyNow = { product_id: "p7", quantity: 1, products: product({ title: "Banana", pack_size: "6 pieces", sale_price: 700, shipping_charge: 0 }) };
    renderAt(<Checkout />, { pathname: "/checkout", state: { buyNow } });
    await waitFor(() => expect(screen.getByText(/Asha · 9876543210/)).toBeTruthy());
    expect(screen.getAllByText("Banana").length).toBeGreaterThan(0);
    expect(screen.queryByText("Tomatoes")).toBeNull();               // bag item not shown
    expect(screen.getByText(/buying this item on its own/i)).toBeTruthy();
    fireEvent.click(screen.getByText(/^Pay ₹700/));
    await waitFor(() => expect(apiPost).toHaveBeenCalledWith("/orders", expect.anything()));
    const body = apiPost.mock.calls.find((c) => c[0] === "/orders")![1];
    expect(body.items).toEqual([{ product_id: "p7", quantity: 1 }]);
    expect(body.coupon_code).toBeNull();
    expect(apiPost.mock.calls.some((c) => c[0] === "/coupons/validate")).toBe(false);
  });

  it("uses the server's amount for Razorpay and clears the coupon + refreshes the bag after payment", async () => {
    addressRows = [savedAddr];
    const refresh = vi.fn();
    cartState = baseCart({ items: [bagLine()], itemCount: 2, refresh });
    sessionStorage.setItem("jp_best_in_town_coupon", "USED");
    let rzpOptions: any;
    (window as any).Razorpay = function (opts: any) { rzpOptions = opts; return { open: () => opts.handler({ razorpay_order_id: "ro", razorpay_payment_id: "rp", razorpay_signature: "sig" }) }; };
    apiPost.mockImplementation(async (url: string) => {
      if (url === "/coupons/validate") return { data: { discount: 100 } };
      if (url === "/orders") return { data: { order_id: "o1", razorpay_order_id: "ro", amount: 195000, currency: "INR", razorpay_key_id: "k" } };
      return { data: {} };
    });
    let landed: any;
    const Probe = () => { landed = useLocation(); return null; };
    renderAt(<Routes><Route path="/checkout" element={<Checkout />} /><Route path="/orders" element={<Probe />} /></Routes>, "/checkout");
    await waitFor(() => expect(screen.getByText(/Asha · 9876543210/)).toBeTruthy());
    fireEvent.click(screen.getByText(/^Pay ₹/));
    await waitFor(() => expect(landed?.pathname).toBe("/orders"), { timeout: 4000 });
    expect(rzpOptions.amount).toBe(195000);
    expect(refresh).toHaveBeenCalled();
    expect(sessionStorage.getItem("jp_best_in_town_coupon")).toBeNull();
    expect(landed.state).toEqual({ justPlaced: true });
  });

  it("closing the payment window unpaid cancels the order so its stock and coupon are freed", async () => {
    addressRows = [savedAddr];
    cartState = baseCart({ items: [bagLine()], itemCount: 2 });
    (window as any).Razorpay = function (opts: any) { return { open: () => opts.modal.ondismiss() }; };
    apiPost.mockImplementation(async (url: string) => {
      if (url === "/coupons/validate") return { data: { discount: 0 } };
      if (url === "/orders") return { data: { order_id: "o1", razorpay_order_id: "ro", amount: 195000, currency: "INR", razorpay_key_id: "k" } };
      return { data: {} };
    });
    renderAt(<Checkout />, "/checkout");
    await waitFor(() => expect(screen.getByText(/Asha · 9876543210/)).toBeTruthy());
    fireEvent.click(screen.getByText(/^Pay ₹/));
    await waitFor(() => expect(apiPost.mock.calls.some((c) => c[0] === "/orders/o1/cancel")).toBe(true), { timeout: 4000 });
  });

  it("a payment that has started is never cancelled by the window closing afterwards", async () => {
    addressRows = [savedAddr];
    cartState = baseCart({ items: [bagLine()], itemCount: 2 });
    (window as any).Razorpay = function (opts: any) {
      return { open: () => { opts.handler({ razorpay_order_id: "ro", razorpay_payment_id: "rp", razorpay_signature: "sig" }); opts.modal.ondismiss(); } };
    };
    apiPost.mockImplementation(async (url: string) => {
      if (url === "/coupons/validate") return { data: { discount: 0 } };
      if (url === "/orders") return { data: { order_id: "o1", razorpay_order_id: "ro", amount: 195000, currency: "INR", razorpay_key_id: "k" } };
      return { data: {} };
    });
    renderAt(<Routes><Route path="/checkout" element={<Checkout />} /><Route path="/orders" element={null} /></Routes>, "/checkout");
    await waitFor(() => expect(screen.getByText(/Asha · 9876543210/)).toBeTruthy());
    fireEvent.click(screen.getByText(/^Pay ₹/));
    await waitFor(() => expect(apiPost.mock.calls.some((c) => c[0] === "/orders/verify-payment")).toBe(true), { timeout: 4000 });
    expect(apiPost.mock.calls.some((c) => String(c[0]).endsWith("/cancel"))).toBe(false);
  });
});

// ================= Buy Now after login =================
describe("pending buy_now action", () => {
  it("after sign-in, goes to checkout WITH the product (the old 'checkout' action carried nothing)", async () => {
    const item: any = { product_id: "p7", quantity: 1, products: product() };
    let landed: any;
    const Probe = () => { landed = useLocation(); return null; };
    const Runner = () => {
      const { setPendingAction } = usePendingAction();
      const { executePendingAction } = usePendingActionExecutor();
      return (
        <>
          <button onClick={() => setPendingAction({ type: "buy_now", item })}>arm</button>
          <button onClick={() => executePendingAction()}>run</button>
        </>
      );
    };
    render(
      <MemoryRouter initialEntries={["/product/x"]}>
        <PendingActionProvider>
          <Routes><Route path="/product/x" element={<Runner />} /><Route path="/checkout" element={<Probe />} /></Routes>
        </PendingActionProvider>
      </MemoryRouter>
    );
    fireEvent.click(screen.getByText("arm"));
    await act(async () => {});
    fireEvent.click(screen.getByText("run"));
    await waitFor(() => expect(landed?.pathname).toBe("/checkout"));
    expect(landed.state.buyNow).toEqual(item);
    expect(sessionStorage.getItem("jp_best_in_town_pending_action")).toBeNull();
  });
});
