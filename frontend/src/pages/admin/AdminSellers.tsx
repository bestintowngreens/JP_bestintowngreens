import { friendlyError } from "../../lib/errorMessage";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import ConfirmModal from "../../components/ConfirmModal";
import BrandedLoader from "../../components/BrandedLoader";
import { useToast } from "../../components/admin/Toast";
import {
  CheckCircle, XCircle, AlertCircle, Eye, Store, MapPin, CreditCard,
  FileText, Phone, Mail, User, Building2, Hash, Percent, Clock,
  ChevronRight, Copy, Check, MessageSquare, ExternalLink, Download
} from "lucide-react";

interface SellerDocument {
  id: string;
  document_type: string;
  original_filename: string | null;
  content_type: string | null;
  uploaded_at: string;
  signed_url: string | null;
}

interface Seller {
  id: string;
  seller_code: string | null;
  business_name: string;
  display_name: string | null;
  email: string;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  pan_number: string | null;
  gst_number: string | null;
  bank_account_number: string | null;
  bank_ifsc: string | null;
  bank_account_holder: string | null;
  commission_rate: number;
  status: "pending" | "approved" | "rejected" | "suspended" | "needs_info";
  admin_notes: string | null;
  invited_by: string | null;
  created_at: string;
  updated_at: string;
  temp_password: string | null;
  user_id: string | null;
  full_name?: string | null;
  documents?: SellerDocument[];
}

// Mirrors MIN_COMMISSION_RATE / MAX_COMMISSION_RATE in
// backend/app/core/commission.py — the backend is what actually enforces
// this, this just keeps the input's slider/bounds from looking wrong.
const MIN_COMMISSION_RATE = 5;
const MAX_COMMISSION_RATE = 15;

const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  pan_card: "PAN Card",
  gst_certificate: "GST Certificate",
  bank_proof: "Bank Proof",
  address_proof: "Address Proof",
};

export default function AdminSellers() {
  const toast = useToast();
  const [sellers, setSellers] = useState<Seller[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState<string | null>(null);
  const [selectedSeller, setSelectedSeller] = useState<Seller | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [rejectNote, setRejectNote] = useState("");
  const [requestNote, setRequestNote] = useState("");
  const [requestedFields, setRequestedFields] = useState<string[]>([]);
  const [approvedPassword, setApprovedPassword] = useState<string | null>(null);
  const [pendingSuspendId, setPendingSuspendId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<"pending" | "approved" | "rejected" | "needs_info" | "suspended">("pending");
  const [commissionDraft, setCommissionDraft] = useState<string>("");
  const [savingCommission, setSavingCommission] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);

  useEffect(() => {
    fetchSellers();
  }, []);

  const fetchSellers = async () => {
    setLoading(true);
    try {
      const res = await api.get("/admin/sellers");
      setSellers(res.data || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const openReview = (seller: Seller) => {
    setSelectedSeller(seller);
    setDrawerOpen(true);
    setApprovedPassword(null);
    setRejectNote(seller.admin_notes || "");
    setRequestNote("");
    setRequestedFields([]);
    setCommissionDraft(String(seller.commission_rate ?? ""));
    fetchSellerDetail(seller.id);
  };

  // The list endpoint returns every seller row but not their uploaded KYC
  // documents (that would mean minting a signed URL per document for
  // every seller on every list load, most of which never get opened) —
  // so the drawer fetches the full detail, documents included, only for
  // the one seller actually being reviewed.
  const fetchSellerDetail = async (id: string) => {
    setLoadingDetail(true);
    try {
      const res = await api.get(`/admin/sellers/${id}`);
      setSelectedSeller((prev) => (prev && prev.id === id ? { ...prev, ...res.data } : prev));
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingDetail(false);
    }
  };

  const saveCommission = async (id: string) => {
    const rate = parseFloat(commissionDraft);
    if (Number.isNaN(rate) || rate < MIN_COMMISSION_RATE || rate > MAX_COMMISSION_RATE) {
      toast.error(`Commission rate must be between ${MIN_COMMISSION_RATE}% and ${MAX_COMMISSION_RATE}%.`);
      return;
    }
    setSavingCommission(true);
    try {
      await api.put(`/admin/sellers/${id}/commission`, { commission_rate: rate });
      setSelectedSeller((prev) => (prev && prev.id === id ? { ...prev, commission_rate: rate } : prev));
      setSellers((prev) => prev.map((s) => (s.id === id ? { ...s, commission_rate: rate } : s)));
      toast.success("Commission rate updated.");
    } catch (err: any) {
      toast.error(friendlyError(err, "Couldn't update commission rate."));
    } finally {
      setSavingCommission(false);
    }
  };

  const closeReview = () => {
    setDrawerOpen(false);
    setSelectedSeller(null);
    setApprovedPassword(null);
  };

  const approve = async (id: string) => {
    setActionId(id);
    try {
      const res = await api.put(`/admin/sellers/${id}/approve`);
      setApprovedPassword(res.data.temp_password);
      // fetchSellers() below refreshes the list in the background, but the
      // drawer is showing `selectedSeller` — a separate, now-stale copy
      // that still says status: "pending". Without updating it directly,
      // the Approve button just stays on screen after a successful
      // approval (masked only when temp_password happens to be non-null
      // and the success box covers for it) — updating it here is what
      // actually makes the drawer reflect what just happened.
      setSelectedSeller((prev) => (prev && prev.id === id ? { ...prev, status: "approved" } : prev));
      toast.success("Seller approved.");
      await fetchSellers();
    } catch (err: any) {
      toast.error(friendlyError(err, "Approval failed."));
    } finally {
      setActionId(null);
    }
  };

  const reject = async (id: string) => {
    if (!rejectNote.trim()) {
      toast.error("Please provide a reason for rejection.");
      return;
    }
    setActionId(id);
    try {
      await api.put(`/admin/sellers/${id}/reject?admin_notes=${encodeURIComponent(rejectNote)}`);
      closeReview();
      toast.success("Seller application rejected.");
      await fetchSellers();
    } catch (err: any) {
      toast.error(friendlyError(err, "Rejection failed."));
    } finally {
      setActionId(null);
    }
  };

  const requestInfo = async (id: string) => {
    if (!requestNote.trim()) {
      toast.error("Please specify what additional information is needed.");
      return;
    }
    setActionId(id);
    try {
      await api.put(`/admin/sellers/${id}/request-info`, {
        admin_notes: requestNote,
        requested_fields: requestedFields
      });
      closeReview();
      toast.success("Requested more information from the seller.");
      await fetchSellers();
    } catch (err: any) {
      toast.error(friendlyError(err, "Request failed."));
    } finally {
      setActionId(null);
    }
  };

  const suspend = async (id: string) => {
    setActionId(id);
    try {
      await api.put(`/admin/sellers/${id}/suspend`);
      closeReview();
      toast.success("Seller suspended — their products are now hidden.");
      await fetchSellers();
    } catch (err: any) {
      toast.error(friendlyError(err, "Suspension failed."));
    } finally {
      setActionId(null);
      setPendingSuspendId(null);
    }
  };

  const copyPassword = (pw: string) => {
    navigator.clipboard.writeText(pw);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const filtered = sellers.filter((s) => s.status === activeTab);

  const statusCounts = {
    pending: sellers.filter((s) => s.status === "pending").length,
    approved: sellers.filter((s) => s.status === "approved").length,
    needs_info: sellers.filter((s) => s.status === "needs_info").length,
    rejected: sellers.filter((s) => s.status === "rejected").length,
    suspended: sellers.filter((s) => s.status === "suspended").length,
  };

  const statusConfig: Record<string, { label: string; color: string; icon: any }> = {
    pending: { label: "Pending Review", color: "bg-amber-100 text-amber-700 border-amber-200", icon: Clock },
    approved: { label: "Approved", color: "bg-emerald-100 text-emerald-700 border-emerald-200", icon: CheckCircle },
    needs_info: { label: "Needs Info", color: "bg-sky-100 text-sky-700 border-sky-200", icon: MessageSquare },
    rejected: { label: "Rejected", color: "bg-red-100 text-red-700 border-red-200", icon: XCircle },
    suspended: { label: "Suspended", color: "bg-gray-100 text-gray-700 border-gray-200", icon: AlertCircle },
  };

  const isFieldMissing = (val: any) => !val || val === "" || val === null;

  const kycFields = [
    { key: "business_name", label: "Business Name", icon: Building2, required: true },
    { key: "display_name", label: "Display Name", icon: Store, required: false },
    { key: "email", label: "Email Address", icon: Mail, required: true },
    { key: "phone", label: "Phone Number", icon: Phone, required: true },
    { key: "address", label: "Street Address", icon: MapPin, required: true },
    { key: "city", label: "City", icon: MapPin, required: true },
    { key: "state", label: "State", icon: MapPin, required: true },
    { key: "pincode", label: "PIN Code", icon: Hash, required: true },
    { key: "pan_number", label: "PAN Number", icon: FileText, required: true },
    { key: "gst_number", label: "GST Number", icon: FileText, required: false },
    { key: "bank_account_number", label: "Bank A/C Number", icon: CreditCard, required: true },
    { key: "bank_ifsc", label: "IFSC Code", icon: CreditCard, required: true },
    { key: "bank_account_holder", label: "Account Holder Name", icon: User, required: true },
  ];

  if (loading) {
    return <BrandedLoader label="Loading seller applications..." />;
  }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="font-display text-xl font-bold text-ink md:text-2xl">Seller Onboarding</h1>
          <p className="font-body text-xs text-muted md:text-sm">KYC verification, compliance review & vendor lifecycle management</p>
        </div>
        <div className="hidden rounded-lg border border-gray-100 bg-white px-3 py-2 md:block">
          <p className="font-body text-xs text-gray-400">
            Total: <span className="font-semibold text-ink">{sellers.length}</span> vendors
          </p>
        </div>
      </div>

      {/* Status Tabs */}
      <div className="mb-6 flex gap-2 overflow-x-auto pb-1">
        {(["pending", "needs_info", "approved", "rejected", "suspended"] as const).map((tab) => {
          const cfg = statusConfig[tab];
          const Icon = cfg.icon;
          return (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 font-body text-xs font-semibold transition-colors ${
                activeTab === tab
                  ? "border-pink bg-pink text-white"
                  : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
              }`}
            >
              <Icon size={14} />
              {cfg.label}
              <span className={`ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] ${activeTab === tab ? "bg-white/20 text-white" : "bg-gray-100 text-gray-500"}`}>
                {statusCounts[tab] || 0}
              </span>
            </button>
          );
        })}
      </div>

      {/* Application Cards */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-gray-100 bg-white p-8 text-center">
          <Store size={32} className="mx-auto mb-2 text-gray-300" />
          <p className="font-body text-sm text-gray-400">No {statusConfig[activeTab].label.toLowerCase()} applications</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((s) => {
            const cfg = statusConfig[s.status];
            const StatusIcon = cfg.icon;
            const missingCount = kycFields.filter((f) => f.required && isFieldMissing(s[f.key as keyof Seller])).length;

            return (
              <div
                key={s.id}
                onClick={() => openReview(s)}
                className="cursor-pointer rounded-xl border border-gray-100 bg-white p-4 transition-shadow hover:shadow-md md:p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center gap-2">
                      <h3 className="truncate font-display text-base font-bold text-ink">{s.business_name}</h3>
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 font-body text-[10px] font-semibold ${cfg.color}`}>
                        <StatusIcon size={10} className="mr-0.5 inline" />
                        {cfg.label}
                      </span>
                    </div>
                    <p className="mb-1 font-body text-xs text-gray-500">
                      {s.seller_code && <span className="font-semibold text-teal">{s.seller_code}</span>}
                      {s.seller_code && " · "}
                      {s.email} · {s.city || "No city"}, {s.state || "No state"}
                    </p>
                    <p className="font-body text-[11px] text-gray-400">
                      Applied {new Date(s.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                      {s.commission_rate && ` · Commission: ${s.commission_rate}%`}
                    </p>
                    {missingCount > 0 && s.status === "pending" && (
                      <p className="mt-1.5 flex items-center gap-1 font-body text-[11px] text-amber-600">
                        <AlertCircle size={12} />
                        {missingCount} required field{missingCount > 1 ? "s" : ""} missing
                      </p>
                    )}
                    {s.admin_notes && (
                      <p className="mt-1.5 rounded bg-gray-50 px-2 py-1 font-body text-[11px] text-gray-500">
                        <MessageSquare size={10} className="mr-1 inline" />
                        {s.admin_notes}
                      </p>
                    )}
                  </div>
                  <ChevronRight size={18} className="mt-1 shrink-0 text-gray-300" />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Review Drawer */}
      {drawerOpen && selectedSeller && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-black/40" onClick={closeReview} />
          <div className="relative w-full max-w-lg overflow-y-auto bg-white shadow-2xl md:max-w-xl">
            {/* Drawer Header */}
            <div className="sticky top-0 z-10 border-b bg-white px-5 py-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-lg font-bold text-ink">Application Review</h2>
                  <p className="font-body text-xs text-gray-400">Due Diligence & KYC Verification</p>
                </div>
                <button
                  onClick={closeReview}
                  className="rounded-full p-1.5 text-gray-400 hover:bg-gray-100"
                >
                  <XCircle size={20} />
                </button>
              </div>
            </div>

            <div className="px-5 py-4">
              {/* Status Banner */}
              <div className={`mb-5 rounded-lg border p-3 ${statusConfig[selectedSeller.status].color}`}>
                <div className="flex items-center gap-2">
                  {(() => {
                    const Icon = statusConfig[selectedSeller.status].icon;
                    return <Icon size={16} />;
                  })()}
                  <span className="font-body text-sm font-semibold">
                    Current Status: {statusConfig[selectedSeller.status].label}
                  </span>
                </div>
                {selectedSeller.admin_notes && (
                  <p className="mt-1 font-body text-xs opacity-80">{selectedSeller.admin_notes}</p>
                )}
              </div>

              {/* KYC Compliance Panel */}
              <div className="mb-5 rounded-xl border border-gray-100 bg-gray-50/50 p-4">
                <h3 className="mb-3 font-display text-sm font-bold text-ink">KYC Compliance Checklist</h3>
                <div className="space-y-2.5">
                  {kycFields.map((field) => {
                    const val = selectedSeller[field.key as keyof Seller];
                    const missing = isFieldMissing(val);
                    const Icon = field.icon;
                    return (
                      <div
                        key={field.key}
                        className={`flex items-start gap-2.5 rounded-lg border p-2.5 ${
                          missing && field.required
                            ? "border-amber-200 bg-amber-50"
                            : missing && !field.required
                            ? "border-gray-100 bg-white"
                            : "border-emerald-200 bg-emerald-50/30"
                        }`}
                      >
                        <Icon size={14} className={`mt-0.5 shrink-0 ${missing ? "text-gray-400" : "text-emerald-600"}`} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between">
                            <span className="font-body text-xs font-semibold text-gray-700">
                              {field.label}
                              {field.required && <span className="ml-0.5 text-red-400">*</span>}
                            </span>
                            {missing && field.required && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 font-body text-[9px] font-bold text-amber-700">
                                MISSING
                              </span>
                            )}
                            {!missing && (
                              <CheckCircle size={12} className="text-emerald-500" />
                            )}
                          </div>
                          <p className={`mt-0.5 truncate font-body text-xs ${missing ? "text-gray-400 italic" : "text-gray-800"}`}>
                            {missing ? "Not provided" : String(val)}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Application Metadata */}
              <div className="mb-5 rounded-xl border border-gray-100 bg-white p-4">
                <h3 className="mb-2 font-display text-sm font-bold text-ink">Application Metadata</h3>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="font-body text-[10px] text-gray-400">Seller ID</p>
                    <p className="font-body text-xs font-semibold text-teal">{selectedSeller.seller_code || "—"}</p>
                  </div>
                  <div>
                    <p className="font-body text-[10px] text-gray-400">Submitted</p>
                    <p className="font-body text-xs text-gray-700">
                      {new Date(selectedSeller.created_at).toLocaleDateString("en-IN")}
                    </p>
                  </div>
                  <div>
                    <p className="font-body text-[10px] text-gray-400">Last Updated</p>
                    <p className="font-body text-xs text-gray-700">
                      {new Date(selectedSeller.updated_at).toLocaleDateString("en-IN")}
                    </p>
                  </div>
                  <div>
                    <p className="font-body text-[10px] text-gray-400">Auth Linked</p>
                    <p className="font-body text-xs text-gray-700">{selectedSeller.user_id ? "Yes" : "No"}</p>
                  </div>
                </div>
              </div>

              {/* Commission Rate */}
              <div className="mb-5 rounded-xl border border-gray-100 bg-white p-4">
                <h3 className="mb-1 font-display text-sm font-bold text-ink">Commission Rate</h3>
                <p className="mb-3 font-body text-[11px] text-gray-400">
                  Platform's cut of this seller's sales. Editable between {MIN_COMMISSION_RATE}% and {MAX_COMMISSION_RATE}%.
                </p>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      type="number"
                      min={MIN_COMMISSION_RATE}
                      max={MAX_COMMISSION_RATE}
                      step={0.5}
                      value={commissionDraft}
                      onChange={(e) => setCommissionDraft(e.target.value)}
                      className="w-full rounded-lg border border-gray-200 px-3 py-2 pr-7 font-body text-sm outline-none focus:ring-2 focus:ring-pink/20"
                    />
                    <Percent size={12} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  </div>
                  <button
                    onClick={() => saveCommission(selectedSeller.id)}
                    disabled={savingCommission || commissionDraft === String(selectedSeller.commission_rate ?? "")}
                    className="shrink-0 rounded-lg bg-ink px-4 py-2 font-body text-xs font-bold text-white hover:bg-ink/90 disabled:opacity-40"
                  >
                    {savingCommission ? "Saving..." : "Save"}
                  </button>
                </div>
              </div>

              {/* Verification Documents */}
              <div className="mb-5 rounded-xl border border-gray-100 bg-white p-4">
                <h3 className="mb-3 font-display text-sm font-bold text-ink">Verification Documents</h3>
                {loadingDetail ? (
                  <p className="font-body text-xs text-gray-400">Loading documents...</p>
                ) : selectedSeller.documents && selectedSeller.documents.length > 0 ? (
                  <div className="space-y-2">
                    {selectedSeller.documents.map((doc) => (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-gray-100 bg-gray-50/50 p-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <FileText size={14} className="shrink-0 text-gray-400" />
                          <div className="min-w-0">
                            <p className="font-body text-xs font-semibold text-gray-700">
                              {DOCUMENT_TYPE_LABELS[doc.document_type] || doc.document_type}
                            </p>
                            <p className="truncate font-body text-[10px] text-gray-400">
                              {doc.original_filename || "—"} · {new Date(doc.uploaded_at).toLocaleDateString("en-IN")}
                            </p>
                          </div>
                        </div>
                        {doc.signed_url ? (
                          <a
                            href={doc.signed_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex shrink-0 items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 py-1 font-body text-[10px] font-semibold text-ink hover:bg-gray-50"
                          >
                            <ExternalLink size={11} />
                            View
                          </a>
                        ) : (
                          <span className="shrink-0 font-body text-[10px] text-gray-400">Unavailable</span>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="flex items-center gap-1.5 font-body text-xs text-gray-400">
                    <Download size={12} />
                    No documents uploaded yet
                  </p>
                )}
              </div>

              {/* Approval Success — Temp Password */}
              {approvedPassword && (
                <div className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <CheckCircle size={16} className="text-emerald-600" />
                    <h3 className="font-display text-sm font-bold text-emerald-800">Seller Approved</h3>
                  </div>
                  <p className="mb-2 font-body text-xs text-emerald-700">
                    Share this temporary password with the seller. They must change it on first login.
                  </p>
                  <div className="flex items-center gap-2 rounded-lg bg-white border border-emerald-200 px-3 py-2">
                    <code className="flex-1 font-mono text-sm text-emerald-800">{approvedPassword}</code>
                    <button
                      onClick={() => copyPassword(approvedPassword)}
                      className="rounded-md bg-emerald-100 p-1.5 text-emerald-700 hover:bg-emerald-200"
                    >
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                </div>
              )}

              {/* Approval Success — existing account, no new password needed
                  (they already log in with their existing customer credentials) */}
              {!approvedPassword && selectedSeller.status === "approved" && (
                <div className="mb-5 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <CheckCircle size={16} className="text-emerald-600" />
                  <p className="font-body text-sm font-semibold text-emerald-800">
                    Seller approved — they already have an account, so they can log in and access their
                    Seller Dashboard right away with their existing credentials.
                  </p>
                </div>
              )}

              {/* Action Panel — Pending */}
              {selectedSeller.status === "pending" && !approvedPassword && (
                <div className="space-y-4">
                  {/* Approve */}
                  <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-4">
                    <h4 className="mb-2 font-body text-sm font-semibold text-emerald-800">Approve Application</h4>
                    <p className="mb-3 font-body text-xs text-emerald-600">
                      Creates a Supabase auth account and sends onboarding credentials.
                    </p>
                    <button
                      onClick={() => approve(selectedSeller.id)}
                      disabled={actionId === selectedSeller.id}
                      className="w-full rounded-full bg-emerald-600 py-2.5 font-body text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {actionId === selectedSeller.id ? "Processing..." : "Approve & Onboard"}
                    </button>
                  </div>

                  {/* Request More Info */}
                  <div className="rounded-xl border border-sky-100 bg-sky-50/50 p-4">
                    <h4 className="mb-2 font-body text-sm font-semibold text-sky-800">Request Additional Information</h4>
                    <p className="mb-3 font-body text-xs text-sky-600">
                      Ask the applicant to provide missing documentation or clarification.
                    </p>
                    <textarea
                      value={requestNote}
                      onChange={(e) => setRequestNote(e.target.value)}
                      placeholder="e.g. Please provide a clearer PAN card scan and your GST registration certificate."
                      className="mb-3 w-full rounded-lg border border-sky-200 bg-white px-3 py-2 font-body text-xs outline-none focus:ring-2 focus:ring-sky-200"
                      rows={3}
                    />
                    <div className="mb-3 flex flex-wrap gap-2">
                      {["PAN Card", "GST Certificate", "Bank Proof", "Address Proof", "Phone Verification"].map((field) => (
                        <button
                          key={field}
                          onClick={() =>
                            setRequestedFields((prev) =>
                              prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field]
                            )
                          }
                          className={`rounded-full border px-2.5 py-1 font-body text-[10px] font-semibold transition-colors ${
                            requestedFields.includes(field)
                              ? "border-sky-400 bg-sky-100 text-sky-700"
                              : "border-gray-200 bg-white text-gray-500 hover:bg-gray-50"
                          }`}
                        >
                          {field}
                        </button>
                      ))}
                    </div>
                    <button
                      onClick={() => requestInfo(selectedSeller.id)}
                      disabled={actionId === selectedSeller.id}
                      className="w-full rounded-full bg-sky-600 py-2.5 font-body text-sm font-bold text-white hover:bg-sky-700 disabled:opacity-50"
                    >
                      {actionId === selectedSeller.id ? "Sending..." : "Send Information Request"}
                    </button>
                  </div>

                  {/* Reject */}
                  <div className="rounded-xl border border-red-100 bg-red-50/50 p-4">
                    <h4 className="mb-2 font-body text-sm font-semibold text-red-800">Reject Application</h4>
                    <p className="mb-3 font-body text-xs text-red-600">
                      Permanently reject. The applicant will be notified with your reason.
                    </p>
                    <textarea
                      value={rejectNote}
                      onChange={(e) => setRejectNote(e.target.value)}
                      placeholder="Reason for rejection (required)..."
                      className="mb-3 w-full rounded-lg border border-red-200 bg-white px-3 py-2 font-body text-xs outline-none focus:ring-2 focus:ring-red-200"
                      rows={3}
                    />
                    <button
                      onClick={() => reject(selectedSeller.id)}
                      disabled={actionId === selectedSeller.id}
                      className="w-full rounded-full bg-red-600 py-2.5 font-body text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {actionId === selectedSeller.id ? "Processing..." : "Reject Application"}
                    </button>
                  </div>
                </div>
              )}

              {/* Action Panel — Needs Info */}
              {selectedSeller.status === "needs_info" && (
                <div className="rounded-xl border border-sky-100 bg-sky-50/50 p-4">
                  <h4 className="mb-2 font-body text-sm font-semibold text-sky-800">Awaiting Seller Response</h4>
                  <p className="font-body text-xs text-sky-600">
                    The applicant has been notified to provide additional information. You can approve once they resubmit.
                  </p>
                  <button
                    onClick={() => approve(selectedSeller.id)}
                    disabled={actionId === selectedSeller.id}
                    className="mt-3 w-full rounded-full bg-emerald-600 py-2.5 font-body text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {actionId === selectedSeller.id ? "Processing..." : "Approve Anyway"}
                  </button>
                </div>
              )}

              {/* Action Panel — Approved */}
              {selectedSeller.status === "approved" && (
                <div className="rounded-xl border border-gray-100 bg-gray-50 p-4">
                  <h4 className="mb-2 font-body text-sm font-semibold text-gray-700">Vendor Management</h4>
                  <button
                    onClick={() => setPendingSuspendId(selectedSeller.id)}
                    disabled={actionId === selectedSeller.id}
                    className="w-full rounded-full border-2 border-red-300 bg-white py-2.5 font-body text-sm font-bold text-red-600 hover:bg-red-50 disabled:opacity-50"
                  >
                    {actionId === selectedSeller.id ? "Processing..." : "Suspend Vendor"}
                  </button>
                </div>
              )}

              {/* Action Panel — Suspended */}
              {selectedSeller.status === "suspended" && (
                <div className="rounded-xl border border-gray-100 bg-gray-50 p-4">
                  <p className="font-body text-xs text-gray-500">This vendor is suspended. All products are hidden from the storefront.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={!!pendingSuspendId}
        title="Suspend this seller?"
        message="All of their products will be hidden from the storefront immediately. They can be reinstated later."
        confirmLabel="Suspend"
        danger
        onConfirm={() => pendingSuspendId && suspend(pendingSuspendId)}
        onCancel={() => setPendingSuspendId(null)}
      />
    </div>
  );
}