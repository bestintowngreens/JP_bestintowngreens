import { useEffect, useState } from "react";
import { api } from "../../lib/api";

export default function SellerSettings() {
  const [seller, setSeller] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.get("/seller/me").then((res) => {
      setSeller(res.data);
      setForm(res.data);
    });
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f: any) => ({ ...f, [e.target.name]: e.target.value }));
    setSaved(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.put("/seller/me", form);
    setSaved(true);
  };

  if (!seller) return null;

  return (
    <div>
      <h1 className="mb-6 font-display text-2xl font-bold text-ink">Settings</h1>

      {seller.seller_code && (
        <p className="mb-4 font-body text-xs text-muted">
          Your Seller ID: <span className="font-bold text-ink">{seller.seller_code}</span>
        </p>
      )}

      {saved && <p className="mb-4 rounded bg-green-50 px-3 py-2 font-body text-sm text-green-600">Profile updated!</p>}

      <form onSubmit={handleSubmit} className="max-w-md space-y-4">
        {[
          { name: "business_name", label: "Business Name" },
          { name: "display_name", label: "Display Name" },
          { name: "phone", label: "Phone" },
          { name: "address", label: "Address" },
          { name: "city", label: "City" },
          { name: "state", label: "State" },
          { name: "pincode", label: "Pincode" },
          { name: "bank_account_number", label: "Bank Account Number" },
          { name: "bank_ifsc", label: "IFSC Code" },
          { name: "bank_account_holder", label: "Account Holder Name" },
        ].map((field) => (
          <div key={field.name}>
            <label className="mb-1 block font-body text-xs font-semibold text-ink">{field.label}</label>
            <input
              name={field.name}
              value={form[field.name] || ""}
              onChange={handleChange}
              className="w-full rounded-md border border-border px-3 py-2 font-body text-sm"
            />
          </div>
        ))}

        <button type="submit" className="rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white">
          Save Changes
        </button>
      </form>
    </div>
  );
}