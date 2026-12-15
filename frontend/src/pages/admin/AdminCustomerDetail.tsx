import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import BrandedLoader from "../../components/BrandedLoader";
import StatusBadge from "../../components/admin/StatusBadge";
import EmptyState from "../../components/admin/EmptyState";
import { useToast } from "../../components/admin/Toast";
import { ArrowLeft, Mail, Phone, Calendar, ShoppingBag, User as UserIcon, Cake, HelpCircle, Send, X as XIcon } from "lucide-react";
import { adminApi } from "../../lib/adminApi";
import { PROFILE_FIELD_ORDER, PROFILE_FIELD_LABELS, ProfileFieldKey } from "../../lib/profileFields";

interface CustomerOrder {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  total: number;
  created_at: string;
}

interface CustomerDetail {
  id: string;
  customer_code: string | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  gender: string | null;
  date_of_birth: string | null;
  requested_profile_fields: ProfileFieldKey[];
  role: string;
  created_at: string;
  order_count: number;
  total_spent: number;
  orders: CustomerOrder[];
}

const GENDER_LABELS: Record<string, string> = {
  male: "Male",
  female: "Female",
  other: "Other",
  prefer_not_to_say: "Prefer not to say",
};

/** date_of_birth is what's stored (see 019_customer_profile_field_requests.sql
 * for why a birthdate rather than a raw age number), but "age" is what the
 * admin actually asked to see — derive it for display rather than showing
 * only a bare date. */
function calculateAge(dob: string): number {
  const birth = new Date(dob);
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const monthDiff = today.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) age--;
  return age;
}

export default function AdminCustomerDetail() {
  const { id } = useParams();
  const toast = useToast();
  const [customer, setCustomer] = useState<CustomerDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [selectedFields, setSelectedFields] = useState<Set<ProfileFieldKey>>(new Set());
  const [sendingRequest, setSendingRequest] = useState(false);

  const load = () => {
    if (!id) return;
    setLoading(true);
    setNotFound(false);
    adminApi
      .get<CustomerDetail>(`/admin/customers/${id}`)
      .then((res) => setCustomer(res.data))
      .catch((err) => {
        if (err?.response?.status === 404) setNotFound(true);
      })
      .finally(() => setLoading(false));
  };

  useEffect(load, [id]);

  if (loading) return <BrandedLoader label="Loading customer..." />;

  if (notFound || !customer) {
    return (
      <div className="mx-auto max-w-[1800px]">
        <Link to="/admin/customers" className="mb-4 inline-flex items-center gap-1.5 font-body text-sm font-semibold text-teal">
          <ArrowLeft size={14} /> Back to customers
        </Link>
        <EmptyState icon={UserIcon} title="Customer not found." description="This account may have been removed." />
      </div>
    );
  }

  // Only fields this customer hasn't actually filled in yet are worth
  // asking for — no point re-requesting a phone number they already gave.
  const missingFields = PROFILE_FIELD_ORDER.filter((key) => !customer[key]);
  const pendingFields = customer.requested_profile_fields || [];

  const toggleField = (key: ProfileFieldKey) => {
    setSelectedFields((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const sendRequest = async (fields: ProfileFieldKey[]) => {
    if (!id) return;
    setSendingRequest(true);
    try {
      await adminApi.patch(`/admin/customers/${id}/request-fields`, { fields });
      setCustomer((c) => (c ? { ...c, requested_profile_fields: fields } : c));
      setSelectedFields(new Set());
      toast.success(
        fields.length ? "Request sent — they'll see it next time they log in." : "Request cancelled."
      );
    } catch {
      toast.error("Couldn't update the request — try again.");
    } finally {
      setSendingRequest(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1800px]">
      <Link to="/admin/customers" className="mb-4 inline-flex items-center gap-1.5 font-body text-sm font-semibold text-teal">
        <ArrowLeft size={14} /> Back to customers
      </Link>

      {/* Profile card */}
      <div className="mb-6 rounded-card border border-border bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-pink font-display text-xl font-bold text-white">
              {(customer.full_name || customer.email || "U").charAt(0).toUpperCase()}
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-ink">{customer.full_name || "—"}</h1>
              {customer.customer_code && (
                <p className="font-body text-xs font-semibold text-teal">{customer.customer_code}</p>
              )}
            </div>
          </div>
          {customer.role === "admin" && (
            <span className="rounded-full bg-navy/10 px-2.5 py-1 font-body text-[11px] font-bold text-navy">Admin</span>
          )}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-2">
          <div className="flex items-center gap-2">
            <Mail size={14} className="shrink-0 text-muted" />
            <span className="font-body text-sm text-ink">{customer.email || "—"}</span>
          </div>
          <div className="flex items-center gap-2">
            <Phone size={14} className="shrink-0 text-muted" />
            <span className="font-body text-sm text-ink">{customer.phone || "—"}</span>
          </div>
          <div className="flex items-center gap-2">
            <UserIcon size={14} className="shrink-0 text-muted" />
            <span className="font-body text-sm text-ink">
              {customer.gender ? GENDER_LABELS[customer.gender] || customer.gender : "—"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Cake size={14} className="shrink-0 text-muted" />
            <span className="font-body text-sm text-ink">
              {customer.date_of_birth
                ? `${new Date(customer.date_of_birth).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} (Age ${calculateAge(customer.date_of_birth)})`
                : "—"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Calendar size={14} className="shrink-0 text-muted" />
            <span className="font-body text-sm text-ink">
              Joined {new Date(customer.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
            </span>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-border pt-4">
          <div>
            <p className="font-body text-xs font-semibold uppercase text-muted">Orders</p>
            <p className="font-display text-lg font-bold text-ink">{customer.order_count}</p>
          </div>
          <div>
            <p className="font-body text-xs font-semibold uppercase text-muted">Total spent</p>
            <p className="font-display text-lg font-bold text-ink">₹{customer.total_spent}</p>
          </div>
        </div>
      </div>

      {/* Request missing details — only shown when there's actually
          something to ask for. The customer sees whatever's currently in
          requested_profile_fields as a skippable popup next time they log
          in (ProfileCompletionModal); this panel is just how that list
          gets set. */}
      {missingFields.length > 0 && (
        <div className="mb-6 rounded-card border border-border bg-white p-5">
          <div className="mb-1 flex items-center gap-2">
            <HelpCircle size={16} className="text-teal" />
            <h2 className="font-display text-base font-bold text-ink">Request missing details</h2>
          </div>
          <p className="mb-3 font-body text-xs text-muted">
            Pick what you'd like this customer to fill in. They'll see it as a skippable popup the next time they log in.
          </p>

          {pendingFields.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2">
              <span className="font-body text-xs font-semibold text-amber-700">
                Waiting on: {pendingFields.map((f) => PROFILE_FIELD_LABELS[f] || f).join(", ")}
              </span>
              <button
                onClick={() => sendRequest([])}
                disabled={sendingRequest}
                className="ml-auto flex items-center gap-1 font-body text-xs font-semibold text-amber-700 underline hover:text-amber-900 disabled:opacity-60"
              >
                <XIcon size={12} /> Cancel request
              </button>
            </div>
          )}

          <div className="mb-4 flex flex-wrap gap-2">
            {missingFields.map((key) => {
              const active = selectedFields.has(key);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => toggleField(key)}
                  className={`rounded-full border px-3 py-1.5 font-body text-xs font-semibold transition-colors ${
                    active ? "border-teal bg-teal/10 text-teal" : "border-border text-muted hover:text-ink"
                  }`}
                >
                  {PROFILE_FIELD_LABELS[key]}
                </button>
              );
            })}
          </div>

          <button
            onClick={() => sendRequest(Array.from(selectedFields))}
            disabled={selectedFields.size === 0 || sendingRequest}
            className="flex items-center gap-1.5 rounded-full bg-teal px-4 py-2 font-body text-xs font-bold text-white disabled:opacity-40"
          >
            <Send size={13} />
            {sendingRequest ? "Sending..." : "Send request"}
          </button>
        </div>
      )}

      {/* Order history */}
      <h2 className="mb-3 font-display text-base font-bold text-ink">Order history</h2>
      {customer.orders.length === 0 ? (
        <EmptyState icon={ShoppingBag} title="No orders yet." description="Orders placed by this customer will show up here." />
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-white">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-border bg-panel">
                <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Order</th>
                <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Status</th>
                <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Payment</th>
                <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Total</th>
                <th className="px-4 py-2.5 font-body text-xs font-bold uppercase text-muted">Placed</th>
              </tr>
            </thead>
            <tbody>
              {customer.orders.map((o) => (
                <tr key={o.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-2.5 font-body text-sm font-semibold text-ink">{o.order_number}</td>
                  <td className="px-4 py-2.5"><StatusBadge status={o.status} /></td>
                  <td className="px-4 py-2.5"><StatusBadge status={o.payment_status} /></td>
                  <td className="px-4 py-2.5 font-body text-sm text-ink">₹{o.total}</td>
                  <td className="px-4 py-2.5 font-body text-xs text-muted">
                    {new Date(o.created_at).toLocaleDateString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
