import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "./AuthContext";
import { isServiceablePincode, loadServiceablePincodes } from "../lib/serviceability";

export interface DeliveryLocation {
  city: string;
  state: string;
  pincode: string;
  display: string;
  lat?: number;
  lng?: number;
}

interface LocationContextType {
  location: DeliveryLocation | null;
  setLocation: (loc: DeliveryLocation | null) => void;
  loading: boolean;
}

const LocationContext = createContext<LocationContextType>({
  location: null,
  setLocation: () => {},
  loading: true,
});

const STORAGE_KEY = "jp_best_in_town_delivery_location";

export function LocationProvider({ children }: { children: ReactNode }) {
  const { user, isLoggedIn } = useAuth();
  const [location, setLocationState] = useState<DeliveryLocation | null>(null);
  const [loading, setLoading] = useState(true);

  // Load location on mount + when auth resolves
  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        await loadServiceablePincodes();
        // 1. Fast path: localStorage
        const stored = localStorage.getItem(STORAGE_KEY);
        let parsed: DeliveryLocation | null = null;
        if (stored) {
          try {
            parsed = JSON.parse(stored);
          } catch {
            localStorage.removeItem(STORAGE_KEY);
          }
        }

        // 2. If logged in, server profile wins (source of truth)
        if (isLoggedIn && user) {
          // maybeSingle — see Account.tsx for why
          const { data: profile } = await supabase
            .from("profiles")
            .select("delivery_location")
            .eq("id", user.id)
            .maybeSingle();

          if (profile?.delivery_location) {
            const serverLoc = profile.delivery_location as DeliveryLocation;
            if (isServiceablePincode(serverLoc.pincode)) {
              setLocationState(serverLoc);
              localStorage.setItem(STORAGE_KEY, JSON.stringify(serverLoc));
            } else {
              setLocationState(null);
              localStorage.removeItem(STORAGE_KEY);
            }
            setLoading(false);
            return;
          }
        }

        if (parsed && isServiceablePincode(parsed.pincode)) {
          setLocationState(parsed);
        } else {
          setLocationState(null);
          localStorage.removeItem(STORAGE_KEY);
        }
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [isLoggedIn, user]);

  const setLocation = useCallback(
    async (loc: DeliveryLocation | null) => {
      const accepted = loc && isServiceablePincode(loc.pincode) ? loc : null;
      setLocationState(accepted);
      if (accepted) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(accepted));
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }

      // Sync to Supabase profile when authenticated
      if (isLoggedIn && user) {
        await supabase
          .from("profiles")
          .update({ delivery_location: accepted })
          .eq("id", user.id);
      }
    },
    [isLoggedIn, user]
  );

  return (
    <LocationContext.Provider value={{ location, setLocation, loading }}>
      {children}
    </LocationContext.Provider>
  );
}

export const useLocation = () => useContext(LocationContext);