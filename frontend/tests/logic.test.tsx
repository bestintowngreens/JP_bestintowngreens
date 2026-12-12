import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const post = vi.fn();
vi.mock("../src/lib/api", () => ({ api: { post: (...a: any[]) => post(...a), get: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));

import { shippingFor, subtotalOf } from "../src/lib/pricing";
import { useCoupon } from "../src/hooks/useCoupon";

const line = (seller: string | null, charge: number, price = 100, qty = 1): any => ({
  quantity: qty,
  products: { sale_price: price, seller_id: seller, shipping_charge: charge },
});

describe("pricing", () => {
  it("charges the highest shipping per seller, summed across sellers", () => {
    expect(shippingFor([line("a", 40), line("a", 70), line("b", 30), line(null, 20)])).toBe(70 + 30 + 20);
  });
  it("is zero for free shipping / empty", () => {
    expect(shippingFor([])).toBe(0);
    expect(shippingFor([line("a", 0)])).toBe(0);
  });
  it("subtotal multiplies by quantity", () => {
    expect(subtotalOf([line("a", 0, 250, 2), line("b", 0, 100, 1)])).toBe(600);
  });
});

describe("useCoupon", () => {
  beforeEach(() => { post.mockReset(); sessionStorage.clear(); });

  it("applies, announces, and persists a valid coupon", async () => {
    post.mockResolvedValue({ data: { discount: 50 } });
    const { result } = renderHook(() => useCoupon(1000));
    act(() => result.current.apply(" save50 "));
    await waitFor(() => expect(result.current.discount).toBe(50));
    expect(post).toHaveBeenCalledWith("/coupons/validate", { code: "SAVE50", subtotal: 1000 });
    expect(result.current.message).toMatch(/saved ₹50/);
    expect(sessionStorage.getItem("jp_best_in_town_coupon")).toBe("SAVE50");
  });

  it("clears an invalid coupon and shows the server's reason", async () => {
    post.mockRejectedValue({ response: { status: 400, data: { detail: "Invalid coupon code" } } });
    const { result } = renderHook(() => useCoupon(1000));
    act(() => result.current.apply("nope"));
    await waitFor(() => expect(result.current.message).toBe("Invalid coupon code"));
    expect(result.current.code).toBeNull();
    expect(result.current.discount).toBe(0);
    expect(sessionStorage.getItem("jp_best_in_town_coupon")).toBeNull();
  });

  it("survives a reload (restores from sessionStorage and revalidates)", async () => {
    sessionStorage.setItem("jp_best_in_town_coupon", "KEEP");
    post.mockResolvedValue({ data: { discount: 30 } });
    const { result } = renderHook(() => useCoupon(500));
    expect(result.current.code).toBe("KEEP");
    await waitFor(() => expect(result.current.discount).toBe(30), { timeout: 2000 });
  });

  it("re-validates against the NEW subtotal when quantities change", async () => {
    post.mockImplementation(async (_u: string, body: any) => ({ data: { discount: body.subtotal * 0.1 } }));
    const { result, rerender } = renderHook(({ s }) => useCoupon(s), { initialProps: { s: 1000 } });
    act(() => result.current.apply("TEN"));
    await waitFor(() => expect(result.current.discount).toBe(100));
    rerender({ s: 2000 });
    await waitFor(() => expect(result.current.discount).toBe(200), { timeout: 2000 });
  });

  it("drops the coupon when the bag falls below its minimum order", async () => {
    post.mockResolvedValueOnce({ data: { discount: 100 } });
    const { result, rerender } = renderHook(({ s }) => useCoupon(s), { initialProps: { s: 1000 } });
    act(() => result.current.apply("MIN"));
    await waitFor(() => expect(result.current.discount).toBe(100));
    post.mockRejectedValue({ response: { status: 400, data: { detail: "Minimum order value of ₹800 required for this coupon" } } });
    rerender({ s: 500 });
    await waitFor(() => expect(result.current.code).toBeNull(), { timeout: 2000 });
    expect(result.current.message).toMatch(/Minimum order/);
    expect(result.current.discount).toBe(0);
  });

  it("keeps the coupon when the check is rate-limited (429) or the network fails", async () => {
    post.mockResolvedValueOnce({ data: { discount: 100 } });
    const { result, rerender } = renderHook(({ s }) => useCoupon(s), { initialProps: { s: 1000 } });
    act(() => result.current.apply("KEEP"));
    await waitFor(() => expect(result.current.discount).toBe(100));
    post.mockRejectedValue({ response: { status: 429 } });
    rerender({ s: 1100 });
    await waitFor(() => expect(result.current.message).toMatch(/Couldn't re-check/), { timeout: 2000 });
    expect(result.current.code).toBe("KEEP");
    expect(result.current.discount).toBe(100);
    post.mockRejectedValue(new Error("Network Error"));
    rerender({ s: 1200 });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(3), { timeout: 2000 });
    expect(result.current.code).toBe("KEEP");
  });

  it("debounces: several quick quantity taps send one validation", async () => {
    post.mockResolvedValue({ data: { discount: 10 } });
    const { result, rerender } = renderHook(({ s }) => useCoupon(s), { initialProps: { s: 1000 } });
    act(() => result.current.apply("DEB"));
    await waitFor(() => expect(result.current.discount).toBe(10));
    post.mockClear();
    rerender({ s: 1100 }); rerender({ s: 1200 }); rerender({ s: 1300 });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1), { timeout: 2000 });
    await new Promise((r) => setTimeout(r, 700));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenLastCalledWith("/coupons/validate", { code: "DEB", subtotal: 1300 });
  });

  it("remove() clears everything and ignores an in-flight check", async () => {
    let release: (v: any) => void = () => {};
    post.mockImplementation(() => new Promise((r) => (release = r)));
    const { result } = renderHook(() => useCoupon(1000));
    act(() => result.current.apply("SLOW"));
    await waitFor(() => expect(post).toHaveBeenCalled());
    act(() => result.current.remove());
    release({ data: { discount: 99 } });
    await new Promise((r) => setTimeout(r, 50));
    expect(result.current.discount).toBe(0);
    expect(result.current.code).toBeNull();
    expect(sessionStorage.getItem("jp_best_in_town_coupon")).toBeNull();
  });

  it("enabled=false (Buy Now) never applies or reads a stored coupon", async () => {
    sessionStorage.setItem("jp_best_in_town_coupon", "BAG");
    const { result } = renderHook(() => useCoupon(1000, false));
    expect(result.current.code).toBeNull();
    expect(result.current.discount).toBe(0);
    await new Promise((r) => setTimeout(r, 700));
    expect(post).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("jp_best_in_town_coupon")).toBe("BAG"); // untouched for the bag
  });
});
