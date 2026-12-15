import AdminProducts from "./AdminProducts";
import AdminProductForm from "./AdminProductForm";

// Editing a product opens its form over the product list, so the list stays in view behind it.
export default function ProductEditOverlay() {
  return (
    <>
      <AdminProducts />
      <div className="fixed inset-0 z-50 overflow-y-auto bg-brand-ink/50 p-3 md:p-8">
        <div className="mx-auto max-w-4xl rounded-2xl bg-white shadow-2xl">
          <AdminProductForm />
        </div>
      </div>
    </>
  );
}
