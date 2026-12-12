/**
 * Translates the raw Postgres error text raised by
 * supabase/022_contact_uniqueness_guard.sql's prevent_duplicate_contact()
 * trigger into a message worth actually showing someone, instead of a
 * generic "couldn't save that" toast. Used anywhere a customer edits
 * their own profiles.phone/email directly via Supabase (Account.tsx,
 * ProfileCompletionModal.tsx) — those writes go straight through RLS,
 * never through the backend, so this trigger is the only thing that
 * ever catches a duplicate on that path, and its raw exception message
 * is genuinely useful here rather than something to hide.
 */
export function describeContactConflict(message: string | undefined | null): string | null {
  if (!message) return null;
  if (message.includes("DUPLICATE_EMAIL")) {
    return "That email is already linked to another account. If it's yours, sign in to that account instead — otherwise use a different email here.";
  }
  if (message.includes("DUPLICATE_PHONE")) {
    return "That phone number is already linked to another account. If it's yours, sign in to that account instead — otherwise use a different number here.";
  }
  return null;
}
