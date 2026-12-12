import { useEffect, useState } from "react";
import { X, Loader2, Send } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { supabase } from "../lib/supabaseClient";
import { PROFILE_FIELD_ORDER, PROFILE_FIELD_LABELS, ProfileFieldKey } from "../lib/profileFields";
import PhoneInput, { isPhoneIncomplete } from "./PhoneInput";
import { describeContactConflict } from "../lib/contactErrors";

/** Shows once a login session finds `requested_profile_fields` non-empty
 * on the customer's own profile (see AuthContext). Both "Save" and
 * "Skip" clear that list server-side — skip is a genuine dismissal, not
 * "ask again on the next page load" — so this naturally stops
 * reappearing without needing any separate session-storage flag; an
 * admin can always send a fresh request later if it's still wanted. Only
 * handles the four fields in profileFields.ts (name/email/phone/date of
 * birth) — address details and "buying for someone else" are handled
 * entirely elsewhere and aren't part of this.
 */
export default function ProfileCompletionModal() {
  const { user, isLoggedIn, refreshUser } = useAuth();
  const { showToast } = useToast();
  const [values, setValues] = useState<Record<ProfileFieldKey, string>>({
    full_name: "",
    email: "",
    phone: "",
    date_of_birth: "",
  });
  const [saving, setSaving] = useState(false);
  const [skipping, setSkipping] = useState(false);

  const requested = (isLoggedIn && user?.requestedProfileFields) || [];
  const requiredMissing = (isLoggedIn && user?.missingRequiredFields) || [];
  // Date of birth is intentionally not collected in this prompt.
  const fields: ProfileFieldKey[] = Array.from(new Set<ProfileFieldKey>([...requiredMissing, ...requested]))
    .filter((f) => f !== "date_of_birth");
  const open = fields.length > 0;

  // Reset the form each time a fresh request appears, so leftover typed
  // text from a previous (already-dismissed) request never lingers.
  useEffect(() => {
    if (open) setValues({ full_name: "", email: "", phone: "", date_of_birth: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user?.id]);

  const clearRequest = async () => {
    if (!user) return;
    // Same write Account.tsx already makes to its own profile row (RLS:
    // auth.uid() = id) — no backend round-trip needed for the
    // customer's own side of this.
    await supabase.from("profiles").update({ requested_profile_fields: [] }).eq("id", user.id);
  };

  const handleSkip = async () => {
    // Name and phone are required for ordering, so they cannot be skipped.
    if (requiredMissing.length > 0) return;
    setSkipping(true);
    try {
      await clearRequest();
      await refreshUser();
    } catch {
      showToast("Couldn't dismiss that — please try again.", "error");
    } finally {
      setSkipping(false);
    }
  };

  // Moved above the `open`/`user` early return below: every hook in this
  // component must run on every render regardless of that condition, or
  // React throws "Rendered more hooks than during the previous render"
  // the first time `open` flips true after a render that returned early.
  useEffect(() => {
    if (!open || !user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving && !skipping) handleSkip();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user, saving, skipping]);

  if (!open || !user) return null;

  const orderedFields = PROFILE_FIELD_ORDER.filter((f) => fields.includes(f));

  const handleSave = async () => {
    const stillMissing = requiredMissing.filter((f) =>
      f === "full_name" ? !values.full_name.trim() : f === "phone" ? isPhoneIncomplete(values.phone) : false,
    );
    if (stillMissing.length > 0) {
      showToast("Please enter your name and a valid 10-digit phone number to continue.", "error");
      return;
    }
    setSaving(true);
    try {
      const update: Record<string, unknown> = { requested_profile_fields: [] };
      if (orderedFields.includes("full_name") && values.full_name.trim()) {
        update.full_name = values.full_name.trim();
      }
      if (orderedFields.includes("email") && values.email.trim()) {
        update.email = values.email.trim();
      }
      if (orderedFields.includes("phone") && !isPhoneIncomplete(values.phone)) {
        update.phone = values.phone.trim();
      }
      if (orderedFields.includes("date_of_birth") && values.date_of_birth) {
        update.date_of_birth = values.date_of_birth;
      }
      const { error } = await supabase.from("profiles").update(update).eq("id", user.id);
      if (error) throw error;
      showToast("Thanks — your details are saved.", "success");
      await refreshUser();
    } catch (err: any) {
      showToast(describeContactConflict(err?.message) || "Couldn't save that — please try again.", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => {
        // Backdrop click acts as Skip, same as Escape (handled above) —
        // but a stray click landing on the card itself (or bubbling up
        // from a child, e.g. PhoneInput's own dropdown) must NOT trigger
        // it, hence the currentTarget check rather than handling any
        // click that reaches this div.
        if (e.target === e.currentTarget && !saving && !skipping) handleSkip();
      }}
    >
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-1 flex items-start justify-between gap-3">
          <h3 className="font-display text-base font-bold text-ink">Help us reach you</h3>
          <button
            aria-label="Skip"
            onClick={handleSkip}
            disabled={saving || skipping || requiredMissing.length > 0}
            className="shrink-0 rounded-full p-1 text-muted hover:bg-panel hover:text-ink disabled:opacity-60"
          >
            <X size={16} />
          </button>
        </div>
        <p className="mb-4 font-body text-sm text-muted">
          A few details on your account are missing. Fill in what you'd like — you can skip anything.
        </p>

        <div className="space-y-3">
          {orderedFields.map((key) => {
            if (key === "phone") {
              return (
                <div key={key}>
                  <label className="mb-1 block font-body text-xs font-semibold text-muted">{PROFILE_FIELD_LABELS[key]}</label>
                  <PhoneInput value={values.phone} onChange={(v) => setValues((f) => ({ ...f, phone: v }))} variant="rounded" />
                </div>
              );
            }
            if (key === "date_of_birth") {
              return (
                <div key={key}>
                  <label className="mb-1 block font-body text-xs font-semibold text-muted">{PROFILE_FIELD_LABELS[key]}</label>
                  <input
                    type="date"
                    max={new Date().toISOString().slice(0, 10)}
                    value={values.date_of_birth}
                    onChange={(e) => setValues((f) => ({ ...f, date_of_birth: e.target.value }))}
                    className="w-full rounded-lg border border-gray-200 px-3 py-2 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
                  />
                </div>
              );
            }
            return (
              <div key={key}>
                <label className="mb-1 block font-body text-xs font-semibold text-muted">{PROFILE_FIELD_LABELS[key]}</label>
                <input
                  type={key === "email" ? "email" : "text"}
                  value={values[key]}
                  onChange={(e) => setValues((f) => ({ ...f, [key]: e.target.value }))}
                  placeholder={key === "email" ? "you@example.com" : "Your name"}
                  className="w-full rounded-lg border border-gray-200 px-3 py-2 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
                />
              </div>
            );
          })}
        </div>

        <div className="mt-5 flex gap-3">
          <button
            onClick={handleSkip}
            disabled={saving || skipping || requiredMissing.length > 0}
            className="flex-1 rounded-full border border-border py-2.5 font-body text-sm font-semibold text-gray-600 hover:bg-panel disabled:opacity-60"
          >
            Skip
          </button>
          <button
            onClick={handleSave}
            disabled={saving || skipping}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-pink py-2.5 font-body text-sm font-bold text-white hover:bg-pink/90 disabled:opacity-60"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            Save
          </button>
        </div>
      </div>
    </div>
  );
}