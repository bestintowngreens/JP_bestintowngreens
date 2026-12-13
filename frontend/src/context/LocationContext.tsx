import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "./AuthContext";
import { api } from "../lib/api";

// Asks the backend whether a point is inside the service area.
// true = inside, false = outside, null = could not check (network).
async function pointServes(loc: DeliveryLocation): Promise<boolean | null> {
  if (loc.lat == null || loc.lng == null) return false;
  try {
    const { data } = await api.post<{ serviceable: boolean }>("/delivery-areas/check", {
      lat: loc.lat,
      lng: loc.lng,
    });
    return !!data.serviceable;
  } catch {
    return null;
  }
}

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
            const ok = await pointServes(serverLoc);
            if (ok !== false) {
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

        if (parsed) {
          const ok = await pointServes(parsed);
          if (ok !== false) {
            setLocationState(parsed);
            // Signed in but no saved location on the profile yet: save this one.
            if (isLoggedIn && user) {
              await supabase.from("profiles").update({ delivery_location: parsed }).eq("id", user.id);
            }
          } else {
            setLocationState(null);
            localStorage.removeItem(STORAGE_KEY);
          }
        } else {
          setLocationState(null);
        }
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [isLoggedIn, user]);

  const setLocation = useCallback(
    async (loc: DeliveryLocation | null) => {
      const ok = loc ? await pointServes(loc) : false;
      const accepted = loc && ok === true ? loc : null;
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