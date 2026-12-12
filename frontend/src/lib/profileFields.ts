// Single source of truth for the profile fields an admin can request from
// a customer (see backend/app/routers/admin.py's REQUESTABLE_PROFILE_FIELDS
// and supabase/019_customer_profile_field_requests.sql). Used by both
// AdminCustomerDetail's "request missing details" panel and the
// customer-facing ProfileCompletionModal, so the two never drift apart on
// field keys or labels.
export type ProfileFieldKey = "full_name" | "email" | "phone" | "date_of_birth";

export const PROFILE_FIELD_ORDER: ProfileFieldKey[] = ["full_name", "email", "phone", "date_of_birth"];

export const PROFILE_FIELD_LABELS: Record<ProfileFieldKey, string> = {
  full_name: "Name",
  email: "Email",
  phone: "Phone number",
  date_of_birth: "Date of birth",
};
