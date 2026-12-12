import { createContext, useContext, useEffect, useState, useCallback, ReactNode } from "react";
import { supabase } from "../lib/supabaseClient";
import { ProfileFieldKey } from "../lib/profileFields";

interface AuthUser {
  id: string;
  email: string;
  role: "customer" | "admin" | "seller" | null;
  /** Independent of `role` — see fetchUser's comment. null means no
   *  seller application exists at all; otherwise pending/approved/
   *  rejected/suspended/needs_info, matching the sellers table. */
  sellerStatus: string | null;
  /** Profile fields an admin has asked this customer to fill in — see
   *  supabase/019_customer_profile_field_requests.sql. Non-empty is what
   *  ProfileCompletionModal watches to decide whether to pop up. */
  requestedProfileFields: ProfileFieldKey[];
  /** Name/phone a customer still has to enter before using the account.
   *  Computed from the profile itself, so new email-only signups are asked
   *  directly without waiting for an admin request. */
  missingRequiredFields: ProfileFieldKey[];
}

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  isAdmin: boolean;
  isSeller: boolean;
  isLoggedIn: boolean;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  isAdmin: false,
  isSeller: false,
  isLoggedIn: false,
  logout: async () => {},
  refreshUser: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchUser = useCallback(async () => {
    try {
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) {
        setUser(null);
        return;
      }

      // maybeSingle — see Account.tsx for why
      const { data: profile } = await supabase
        .from("profiles")
        .select("role,full_name,phone,requested_profile_fields")
        .eq("id", data.user.id)
        .maybeSingle();

      // Seller status is deliberately NOT read from profiles.role — that
      // field only ever distinguishes admin vs. customer (see
      // require_admin on the backend). Whether someone is an approved
      // seller lives entirely in the sellers table (see require_seller,
      // which checks THIS table, not profiles.role at all), which is what
      // correctly allows a customer — or even an admin — to also be an
      // approved seller at the same time, without either role overwriting
      // the other.
      const { data: sellerRow } = await supabase
        .from("sellers")
        .select("status")
        .eq("user_id", data.user.id)
        .maybeSingle();

      setUser({
        id: data.user.id,
        email: data.user.email || "",
        role: profile?.role || "customer",
        sellerStatus: sellerRow?.status || null,
        requestedProfileFields: (profile?.requested_profile_fields || []) as ProfileFieldKey[],
        missingRequiredFields: (profile?.role === "customer" || !profile?.role
          ? [
              ...(profile?.full_name?.trim() ? [] : ["full_name"]),
              ...(profile?.phone?.trim() ? [] : ["phone"]),
            ]
          : []) as ProfileFieldKey[],
      });
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    const init = async () => {
      await fetchUser();
      if (mounted) setLoading(false);
    };

    init();

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        setUser(null);
        setLoading(false);
        return;
      }
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
        if (session?.user) {
          fetchUser().then(() => {
            if (mounted) setLoading(false);
          });
        } else {
          setUser(null);
          if (mounted) setLoading(false);
        }
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [fetchUser]);

  const refreshUser = useCallback(async () => {
    setLoading(true);
    await fetchUser();
    setLoading(false);
  }, [fetchUser]);

  const logout = useCallback(async () => {
    setLoading(true);
    await supabase.auth.signOut();
    setUser(null);
    setLoading(false);
  }, []);

  const isAdmin = user?.role === "admin";
  const isSeller = user?.sellerStatus === "approved";
  const isLoggedIn = !!user;

  return (
    <AuthContext.Provider
      value={{ user, loading, isAdmin, isSeller, isLoggedIn, logout, refreshUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);