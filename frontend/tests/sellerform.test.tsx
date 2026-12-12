import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";

const apiGet = vi.fn();
const apiPost = vi.fn();
vi.mock("../src/lib/api", () => ({ api: { get: (...a: any[]) => apiGet(...a), post: (...a: any[]) => apiPost(...a), put: vi.fn() } }));
vi.mock("../src/components/product-form/ImageManager", () => ({ default: () => null, hasPendingUploads: () => false }));

import SellerProductForm from "../src/pages/seller/SellerProductForm";

const mount = () =>
  render(
    <MemoryRouter initialEntries={["/seller/products/new"]}>
      <Routes>
        <Route path="/seller/products/new" element={<SellerProductForm />} />
        <Route path="/seller/products" element={<div>products-list</div>} />
      </Routes>
    </MemoryRouter>
  );

function fillEverythingExceptShipping(container: HTMLElement) {
  const inputs = container.querySelectorAll("input");
  const byPlaceholder = (p: string) => container.querySelector(`input[placeholder="${p}"]`) as HTMLInputElement;
  fireEvent.change(byPlaceholder("e.g. Fresh tomatoes / Homemade murukku"), { target: { value: "Test Tomatoes" } });
  fireEvent.change(container.querySelector("select") as HTMLSelectElement, { target: { value: "c1" } });
  const numbers = [...inputs].filter((i) => i.type === "number" && !i.placeholder);
  fireEvent.change(numbers[0], { target: { value: "1000" } }); // MRP
  fireEvent.change(numbers[1], { target: { value: "800" } });  // sale price
  fireEvent.change(numbers[2], { target: { value: "5" } });    // stock
}

describe("Seller product form: free shipping is never the default", () => {
  beforeEach(() => {
    apiGet.mockReset(); apiPost.mockReset();
    apiGet.mockImplementation(async (url: string) => {
      if (url === "/categories") return { data: [{ id: "c1", name: "Vegetables" }] };
      return { data: [] };
    });
    apiPost.mockResolvedValue({ data: {} });
  });

  it("the shipping field starts empty and is marked required", async () => {
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('input[placeholder="e.g. 49"]')).toBeTruthy());
    const ship = container.querySelector('input[placeholder="e.g. 49"]') as HTMLInputElement;
    expect(ship.value).toBe("");
    expect(ship.required).toBe(true);
  });

  it("a blank shipping charge blocks saving, with a message saying 0 means free", async () => {
    const { container } = mount();
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith("/categories"));
    await waitFor(() => expect(container.querySelector("select option[value='c1']")).toBeTruthy());
    fillEverythingExceptShipping(container);
    const submit = [...container.querySelectorAll("button")].find((b) => /submit|save|publish|create/i.test(b.textContent || ""))!;
    fireEvent.click(submit);
    await waitFor(() => expect(screen.getByText(/Enter a shipping charge/i)).toBeTruthy());
    expect(apiPost).not.toHaveBeenCalled();
  });

  it("an explicit 0 is accepted and sent as 0 (the seller chose free shipping)", async () => {
    const { container } = mount();
    await waitFor(() => expect(container.querySelector("select option[value='c1']")).toBeTruthy());
    fillEverythingExceptShipping(container);
    fireEvent.change(container.querySelector('input[placeholder="e.g. 49"]') as HTMLInputElement, { target: { value: "0" } });
    const submit = [...container.querySelectorAll("button")].find((b) => /submit|save|publish|create/i.test(b.textContent || ""))!;
    fireEvent.click(submit);
    await waitFor(() => expect(apiPost).toHaveBeenCalled());
    expect(apiPost.mock.calls[0][1].proposed_data.shipping_charge).toBe(0);
  });
});
