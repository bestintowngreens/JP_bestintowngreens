import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { ReactNode } from "react";

let getImpl: (...a: any[]) => Promise<any>;
vi.mock("../src/lib/api", () => ({ api: { get: (...a: any[]) => getImpl(...a), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
let session: any = { session: {} };
vi.mock("../src/lib/supabaseClient", () => ({
  supabase: { auth: { getSession: async () => ({ data: session }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } },
}));
import { CartProvider, useCart } from "../src/hooks/useCart";

const wrapper = ({ children }: { children: ReactNode }) => <CartProvider>{children}</CartProvider>;

describe("CartProvider", () => {
  it("starts in the loading state (not 'empty') and finishes loading", async () => {
    getImpl = async () => ({ data: [{ id: "a" }] });
    const { result } = renderHook(() => useCart(), { wrapper });
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items).toHaveLength(1);
  });

  it("logged out: loading ends with an empty bag", async () => {
    session = { session: null };
    getImpl = async () => { throw new Error("should not be called"); };
    const { result } = renderHook(() => useCart(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items).toEqual([]);
    session = { session: {} };
  });

  it("a failed load sets loadError and ends loading", async () => {
    getImpl = async () => { throw { response: { data: { detail: "down" } } }; };
    const { result } = renderHook(() => useCart(), { wrapper });
    await waitFor(() => expect(result.current.loadError).toBe("down"));
    expect(result.current.loading).toBe(false);
  });

  it("an OLDER response arriving late can't overwrite a NEWER one", async () => {
    const releases: Array<(v: any) => void> = [];
    getImpl = () => new Promise((r) => releases.push(r));
    const { result } = renderHook(() => useCart(), { wrapper });
    await waitFor(() => expect(releases.length).toBe(1));          // initial load in flight
    let second: Promise<void>;
    act(() => { second = result.current.refresh(); });
    await waitFor(() => expect(releases.length).toBe(2));          // newer refresh in flight
    await act(async () => { releases[1]({ data: [{ id: "NEW" }] }); await second; });
    expect(result.current.items).toEqual([{ id: "NEW" }]);
    await act(async () => { releases[0]({ data: [{ id: "OLD" }] }); });   // stale answer lands afterwards
    expect(result.current.items).toEqual([{ id: "NEW" }]);
    expect(result.current.loading).toBe(false);
  });
});
