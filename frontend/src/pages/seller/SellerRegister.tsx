import { friendlyError } from "../../lib/errorMessage";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { UploadCloud, CheckCircle2, X } from "lucide-react";
import { api } from "../../lib/api";

// Mirrors DOCUMENT_TYPES in backend/app/core/seller_documents.py — kept as
// a small static list here rather than fetched from GET /seller/document-types
// so the form still renders instantly with no extra round trip; the
// backend allowlist is what's actually authoritative and enforced.
const DOCUMENT_FIELDS: { key: string; label: string; helper: string }[] = [
  { key: "pan_card", label: "PAN Card", helper: "Clear photo or scan of your PAN card" },
  { key: "gst_certificate", label: "GST Certificate", helper: "If you have GST registration" },
  { key: "bank_proof", label: "Bank Proof", helper: "Cancelled cheque or passbook first page" },
  { key: "address_proof", label: "Address Proof", helper: "Utility bill, Aadhaar, or rent agreement" },
];

const ACCEPTED_TYPES = "image/jpeg,image/png,image/webp,application/pdf";

export default function SellerRegister() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [form, setForm] = useState({
    email: "",
    business_name: "",
    display_name: "",
    phone: "",
    address: "",
    city: "",
    state: "",
    pincode: "",
    pan_number: "",
    gst_number: "",
    bank_account_number: "",
    bank_ifsc: "",
    bank_account_holder: "",
  });
  const [documents, setDocuments] = useState<Record<string, File | null>>({
    pan_card: null,
    gst_certificate: null,
    bank_proof: null,
    address_proof: null,
  });

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
  };

  const handleFileSelect = (docKey: string, file: File | null) => {
    setDocuments((d) => ({ ...d, [docKey]: file }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setUploadNotice(null);
    try {
      const res = await api.post("/seller/register", form);
      const sellerId = res.data.seller_id;
      // Short-lived token that authorizes document uploads for THIS
      // application only (applicants have no login yet).
      const uploadToken = res.data.upload_token;

      // Upload whichever KYC documents were attached. These are optional —
      // a failed upload shouldn't block the application itself, since it's
      // already been submitted by this point — but we do let the applicant
      // know if one didn't go through so they can re-add it later or reach
      // out to support instead of assuming everything succeeded silently.
      const selected = Object.entries(documents).filter(([, file]) => file);
      if (selected.length > 0) {
        const failures: string[] = [];
        for (const [docKey, file] of selected) {
          if (!file) continue;
          const fd = new FormData();
          fd.append("file", file);
          try {
            await api.post(
              `/seller/register/${sellerId}/documents?document_type=${docKey}`,
              fd,
              { headers: { "X-Application-Token": uploadToken } }
            );
          } catch {
            const label = DOCUMENT_FIELDS.find((f) => f.key === docKey)?.label || docKey;
            failures.push(label);
          }
        }
        if (failures.length > 0) {
          setUploadNotice(
            `Application submitted, but these documents didn't upload: ${failures.join(", ")}. You can share them with support after approval.`
          );
        }
      }

      navigate("/seller/thank-you");
    } catch (err: any) {
      setError(friendlyError(err, "Something went wrong. Please try again."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg px-4 py-8">
      <h1 className="mb-2 font-display text-2xl font-bold text-ink">Become a Seller</h1>
      <p className="mb-6 font-body text-sm text-muted">Join JP's Best in Town and reach customers in our selected local delivery areas</p>

      {error && (
        <p className="mb-4 rounded bg-red-50 px-3 py-2 font-body text-sm text-red-500">{error}</p>
      )}
      {uploadNotice && (
        <p className="mb-4 rounded bg-amber-50 px-3 py-2 font-body text-sm text-amber-700">{uploadNotice}</p>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1 block font-body text-xs font-semibold text-ink">Email *</label>
          <input
            name="email"
            type="email"
            required
            value={form.email}
            onChange={handleChange}
            placeholder="your@email.com"
            className="w-full rounded-md border border-border px-3 py-2 font-body text-sm"
          />
        </div>

        <div>
          <label className="mb-1 block font-body text-xs font-semibold text-ink">Business Name *</label>
          <input
            name="business_name"
            required
            value={form.business_name}
            onChange={handleChange}
            className="w-full rounded-md border border-border px-3 py-2 font-body text-sm"
          />
        </div>

        <div>
          <label className="mb-1 block font-body text-xs font-semibold text-ink">Display Name</label>
          <input
            name="display_name"
            value={form.display_name}
            onChange={handleChange}
            placeholder="How customers will see you"
            className="w-full rounded-md border border-border px-3 py-2 font-body text-sm"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink">Phone *</label>
            <input
              name="phone"
              required
              value={form.phone}
              onChange={handleChange}
              className="w-full rounded-md border border-border px-3 py-2 font-body text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink">Pincode *</label>
            <input
              name="pincode"
              required
              value={form.pincode}
              onChange={handleChange}
              className="w-full rounded-md border border-border px-3 py-2 font-body text-sm"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block font-body text-xs font-semibold text-ink">Address *</label>
          <input
            name="address"
            required
            value={form.address}
            onChange={handleChange}
            className="w-full rounded-md border border-border px-3 py-2 font-body text-sm"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink">City *</label>
            <input name="city" required value={form.city} onChange={handleChange}
              className="w-full rounded-md border border-border px-3 py-2 font-body text-sm" />
          </div>
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink">State *</label>
            <input name="state" required value={form.state} onChange={handleChange}
              className="w-full rounded-md border border-border px-3 py-2 font-body text-sm" />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink">PAN Number</label>
            <input name="pan_number" value={form.pan_number} onChange={handleChange}
              className="w-full rounded-md border border-border px-3 py-2 font-body text-sm" />
          </div>
          <div>
            <label className="mb-1 block font-body text-xs font-semibold text-ink">GST Number</label>
            <input name="gst_number" value={form.gst_number} onChange={handleChange}
              className="w-full rounded-md border border-border px-3 py-2 font-body text-sm" />
          </div>
        </div>

        <div className="border-t border-border pt-4">
          <p className="mb-3 font-body text-xs font-semibold text-ink">Bank Details (for payouts)</p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-body text-xs font-semibold text-ink">Account Number</label>
              <input name="bank_account_number" value={form.bank_account_number} onChange={handleChange}
                className="w-full rounded-md border border-border px-3 py-2 font-body text-sm" />
            </div>
            <div>
              <label className="mb-1 block font-body text-xs font-semibold text-ink">IFSC Code</label>
              <input name="bank_ifsc" value={form.bank_ifsc} onChange={handleChange}
                className="w-full rounded-md border border-border px-3 py-2 font-body text-sm" />
            </div>
          </div>
          <div className="mt-3">
            <label className="mb-1 block font-body text-xs font-semibold text-ink">Account Holder Name</label>
            <input name="bank_account_holder" value={form.bank_account_holder} onChange={handleChange}
              className="w-full rounded-md border border-border px-3 py-2 font-body text-sm" />
          </div>
        </div>

        <div className="border-t border-border pt-4">
          <p className="mb-1 font-body text-xs font-semibold text-ink">KYC Documents</p>
          <p className="mb-3 font-body text-[11px] text-muted">
            Upload clear photos or PDFs to speed up verification. JPG, PNG, or PDF, up to 10MB each.
          </p>
          <div className="space-y-2.5">
            {DOCUMENT_FIELDS.map((doc) => {
              const file = documents[doc.key];
              return (
                <div key={doc.key} className="rounded-md border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-body text-xs font-semibold text-ink">{doc.label}</p>
                      <p className="truncate font-body text-[10px] text-muted">{doc.helper}</p>
                    </div>
                    {file ? (
                      <button
                        type="button"
                        onClick={() => handleFileSelect(doc.key, null)}
                        className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 font-body text-[10px] font-semibold text-emerald-700"
                      >
                        <CheckCircle2 size={12} />
                        Attached
                        <X size={12} />
                      </button>
                    ) : (
                      <label className="flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border px-2.5 py-1 font-body text-[10px] font-semibold text-ink hover:bg-gray-50">
                        <UploadCloud size={12} />
                        Upload
                        <input
                          type="file"
                          accept={ACCEPTED_TYPES}
                          className="hidden"
                          onChange={(e) => handleFileSelect(doc.key, e.target.files?.[0] || null)}
                        />
                      </label>
                    )}
                  </div>
                  {file && (
                    <p className="mt-1.5 truncate font-body text-[10px] text-gray-400">{file.name}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-full bg-pink py-3 font-body text-sm font-bold text-white hover:bg-pink/90 disabled:opacity-50"
        >
          {loading ? "Submitting..." : "Submit Application"}
        </button>

        <p className="text-center font-body text-xs text-muted">
          No account needed. We'll email your login credentials after approval.
        </p>
      </form>
    </div>
  );
}
