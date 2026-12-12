import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { describeContactConflict } from "../lib/contactErrors";
import {
  MapPin, Plus, Trash2, Star, LogOut, ChevronRight,
  Crosshair, ExternalLink, Navigation, Loader2, Home, Briefcase, Building,
  HelpCircle, Truck, FileText, ShieldCheck, Info, Pencil, Check, X as XIcon
} from "lucide-react";
import ConfirmModal from "../components/ConfirmModal";
import LocationFields from "../components/LocationFields";
import PhoneInput, { isPhoneIncomplete } from "../components/PhoneInput";

interface Address {
  id: string;
  full_name: string;
  phone: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  pincode: string;
  country: string;
  district: string | null;
  landmark: string | null;
  address_type: "home" | "work" | "other";
  is_default: boolean;
  lat: number | null;
  lng: number | null;
}

const ADDRESS_TYPE_OPTIONS: { value: "home" | "work" | "other"; label: string; icon: typeof Home }[] = [
  { value: "home", label: "Home", icon: Home },
  { value: "work", label: "Work", icon: Briefcase },
  { value: "other", label: "Other", icon: Building },
];

const HELP_LINKS = [
  { href: "/faqs", label: "FAQs", icon: HelpCircle },
  { href: "/shipping", label: "Shipping Policy", icon: Truck },
  { href: "/terms", label: "Terms & Conditions", icon: FileText },
  { href: "/privacy", label: "Privacy Policy", icon: ShieldCheck },
  { href: "/about", label: "About JP's Best in Town", icon: Info },
];

export default function Account() {
  const navigate = useNavigate();
  const { user, isAdmin, isSeller, logout } = useAuth();
  const { showToast } = useToast();
  const [profile, setProfile] = useState<any>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileForm, setProfileForm] = useState({ full_name: "", gender: "", phone: "", date_of_birth: "" });
  const [savingProfile, setSavingProfile] = useState(false);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const [form, setForm] = useState({
    full_name: "",
    phone: "",
    line1: "",
    line2: "",
    city: "",
    state: "",
    pincode: "",
    country: "India",
    district: "",
    landmark: "",
    address_type: "home" as "home" | "work" | "other",
    is_default: false,
    lat: null as number | null,
    lng: null as number | null,
  });

  useEffect(() => {
    if (!user) {
      navigate("/login");
      return;
    }
    fetchData();
  }, [user, navigate]);

  const fetchData = async () => {
    setLoading(true);
    try {
      // maybeSingle (not single): a missing profiles row should mean
      // "nothing loaded yet", not throw a 406 — see
      // 015_profile_creation_trigger.sql for why this shouldn't happen
      // going forward, but this keeps the page from breaking outright
      // if it ever does (e.g. the trigger being missing on a fresh
      // Supabase project that hasn't run migrations yet).
      const { data: profileData } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", user!.id)
        .maybeSingle();
      setProfile(profileData);

      const { data: addrData } = await supabase
        .from("addresses")
        .select("*")
        .eq("user_id", user!.id)
        .order("is_default", { ascending: false });
      setAddresses((addrData || []) as Address[]);
    } finally {
      setLoading(false);
    }
  };

  const detectLocation = () => {
    setDetectingLocation(true);
    setLocationError(null);

    if (!navigator.geolocation) {
      setLocationError("Geolocation is not supported by your browser.");
      setDetectingLocation(false);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords;
        setForm((f) => ({ ...f, lat: latitude, lng: longitude }));

        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&zoom=18&addressdetails=1`
          );
          if (!res.ok) throw new Error("Geocoding service unavailable");
          const data = await res.json();
          const addr = data.address || {};

          const house = addr.house_number || addr.house_name || "";
          const road = addr.road || addr.street || addr.suburb || addr.neighbourhood || "";
          const line1Parts = [house, road].filter(Boolean);
          const line1 = line1Parts.join(", ");

          setForm((f) => ({
            ...f,
            line1: line1 || road || "",
            line2: addr.suburb && addr.road ? addr.suburb : "",
            city: addr.city || addr.town || addr.village || addr.county || "",
            state: addr.state || addr.state_district || "",
            pincode: addr.postcode || "",
            // Nominatim has no single "district" field — state_district or
            // county is the closest analog and is only used as a fallback
            // when GPS is the source; the Pincode field's own lookup (via
            // LocationFields) is the more reliable source for this and
            // will overwrite it if the person also fills in a pincode.
            district: addr.state_district || addr.county || f.district,
            landmark: addr.landuse || addr.amenity || "",
          }));
        } catch {
          setLocationError("Could not determine your full address from location. Coordinates saved — please fill in the remaining fields manually.");
        }
        setDetectingLocation(false);
      },
      (err) => {
        let msg = "Unable to detect location. Please enter your address manually.";
        if (err.code === 1) {
          msg = "Location permission denied. Please enable location access in your browser settings or enter your address manually.";
        } else if (err.code === 2) {
          msg = "Location information is unavailable. Please enter your address manually.";
        } else if (err.code === 3) {
          msg = "Location detection timed out. Please try again or enter your address manually.";
        }
        setLocationError(msg);
        setDetectingLocation(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  };

  const openMapPicker = () => {
    const lat = form.lat || 20.5937;
    const lng = form.lng || 78.9629;
    window.open(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`, "_blank", "noopener,noreferrer");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    if (!form.full_name.trim() || isPhoneIncomplete(form.phone) || !form.line1.trim() || !form.city.trim() || !form.state.trim() || !form.pincode.trim() || !form.district.trim()) {
      return;
    }

    setSaving(true);
    try {
      const payload = {
        user_id: user.id,
        full_name: form.full_name.trim(),
        phone: form.phone.trim(),
        line1: form.line1.trim(),
        line2: form.line2.trim() || null,
        city: form.city.trim(),
        state: form.state.trim(),
        pincode: form.pincode.trim(),
        country: form.country,
        district: form.district.trim(),
        landmark: form.landmark.trim() || null,
        address_type: form.address_type,
        is_default: form.is_default,
        lat: form.lat,
        lng: form.lng,
      };

      if (form.is_default) {
        await supabase.from("addresses").update({ is_default: false }).eq("user_id", user.id);
      }

      if (editingId) {
        await supabase.from("addresses").update(payload).eq("id", editingId);
      } else {
        await supabase.from("addresses").insert(payload);
      }

      setShowForm(false);
      setEditingId(null);
      resetForm();
      await fetchData();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await supabase.from("addresses").delete().eq("id", id);
    setDeleteTarget(null);
    await fetchData();
  };

  const handleSetDefault = async (id: string) => {
    if (!user) return;
    await supabase.from("addresses").update({ is_default: false }).eq("user_id", user.id);
    await supabase.from("addresses").update({ is_default: true }).eq("id", id);
    await fetchData();
  };

  const startEdit = (addr: Address) => {
    setForm({
      full_name: addr.full_name,
      phone: addr.phone,
      line1: addr.line1,
      line2: addr.line2 || "",
      city: addr.city,
      state: addr.state,
      pincode: addr.pincode,
      country: addr.country || "India",
      district: addr.district || "",
      landmark: addr.landmark || "",
      address_type: addr.address_type || "home",
      is_default: addr.is_default,
      lat: addr.lat,
      lng: addr.lng,
    });
    setEditingId(addr.id);
    setShowForm(true);
    setLocationError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const resetForm = () => {
    setForm({
      full_name: profile?.full_name || "",
      phone: profile?.phone || "",
      line1: "",
      line2: "",
      city: "",
      state: "",
      pincode: "",
      country: "India",
      district: "",
      landmark: "",
      address_type: "home",
      is_default: false,
      lat: null,
      lng: null,
    });
    setLocationError(null);
  };

  const handleLogout = async () => {
    await logout();
    navigate("/");
  };

  const startEditProfile = () => {
    setProfileForm({
      full_name: profile?.full_name || "",
      gender: profile?.gender || "",
      phone: profile?.phone || "",
      date_of_birth: profile?.date_of_birth || "",
    });
    setEditingProfile(true);
  };

  const handleSaveProfile = async () => {
    if (!user) return;
    setSavingProfile(true);
    try {
      const update = {
        full_name: profileForm.full_name.trim() || null,
        gender: profileForm.gender || null,
        phone: isPhoneIncomplete(profileForm.phone) ? null : profileForm.phone.trim(),
        date_of_birth: profileForm.date_of_birth || null,
      };
      const { error } = await supabase
        .from("profiles")
        .update(update)
        .eq("id", user.id);
      if (!error) {
        setProfile((p: any) => ({ ...p, ...update }));
        setEditingProfile(false);
      } else {
        // Most likely cause of a real (non-network) error here: the
        // phone number just entered is already linked to a different
        // account — see 022_contact_uniqueness_guard.sql's trigger.
        showToast(describeContactConflict(error.message) || "Couldn't save that — please try again.", "error");
      }
    } finally {
      setSavingProfile(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center px-4 py-16">
        <Loader2 size={24} className="animate-spin text-pink" />
      </div>
    );
  }

  return (
    <div className="px-4 py-6 md:py-10">
      {/* Profile summary */}
      <div className="mb-6 border border-border bg-white p-5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-pink font-display text-xl font-bold text-white md:h-16 md:w-16 md:text-2xl">
              {(profile?.full_name || user?.email || "U").charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-xl font-bold text-ink md:text-2xl">
                Hi, {profile?.full_name?.trim().split(" ")[0] || "there"}
              </h1>
              <p className="truncate font-body text-xs text-muted md:text-sm">{user?.email}</p>
              {profile?.phone && (
                <p className="truncate font-body text-xs text-muted md:text-sm">{profile.phone}</p>
              )}
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {isAdmin && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-navy/10 px-2 py-0.5 font-body text-[10px] font-bold text-navy">
                    <Star size={8} fill="currentColor" /> Admin
                  </span>
                )}
                {isSeller && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-teal/10 px-2 py-0.5 font-body text-[10px] font-bold text-teal">
                    <Briefcase size={8} /> Seller
                  </span>
                )}
                {!isAdmin && !isSeller && profile?.created_at && (
                  <span className="font-body text-[10px] text-muted">
                    Member since{" "}
                    {new Date(profile.created_at).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}
                  </span>
                )}
              </div>
            </div>
          </div>
          {!editingProfile && (
            <button
              type="button"
              onClick={startEditProfile}
              className="flex shrink-0 items-center gap-1 rounded-full border border-border px-2.5 py-1 font-body text-xs font-semibold text-muted hover:text-ink"
            >
              <Pencil size={12} /> Edit
            </button>
          )}
        </div>

        {editingProfile && (
          <div className="mt-4 space-y-3 border-t border-border pt-4">
            <div>
              <label className="mb-1 block font-body text-xs font-semibold text-muted">Full name</label>
              <input
                type="text"
                value={profileForm.full_name}
                onChange={(e) => setProfileForm((f) => ({ ...f, full_name: e.target.value }))}
                placeholder="Your name"
                className="w-full rounded-lg border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
              />
            </div>
            <div>
              <label className="mb-1 block font-body text-xs font-semibold text-muted">Gender (optional)</label>
              <select
                value={profileForm.gender}
                onChange={(e) => setProfileForm((f) => ({ ...f, gender: e.target.value }))}
                className="w-full rounded-lg border border-border bg-white px-3 py-2 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
              >
                <option value="">Prefer not to say</option>
                <option value="female">Female</option>
                <option value="male">Male</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-body text-xs font-semibold text-muted">Phone (optional)</label>
              <PhoneInput
                value={profileForm.phone}
                onChange={(v) => setProfileForm((f) => ({ ...f, phone: v }))}
                variant="rounded"
              />
            </div>
            <div>
              <label className="mb-1 block font-body text-xs font-semibold text-muted">Date of birth (optional)</label>
              <input
                type="date"
                max={new Date().toISOString().slice(0, 10)}
                value={profileForm.date_of_birth}
                onChange={(e) => setProfileForm((f) => ({ ...f, date_of_birth: e.target.value }))}
                className="w-full rounded-lg border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSaveProfile}
                disabled={savingProfile}
                className="flex items-center gap-1.5 rounded-lg bg-pink px-3.5 py-2 font-body text-xs font-semibold text-white disabled:opacity-60"
              >
                {savingProfile ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditingProfile(false)}
                disabled={savingProfile}
                className="flex items-center gap-1.5 rounded-lg border border-border px-3.5 py-2 font-body text-xs font-semibold text-muted"
              >
                <XIcon size={13} /> Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Orders/Wishlist/Returns quick-actions used to live here as a tile
          grid — removed since AccountLayout's sidebar (desktop) and tab
          strip (mobile) now cover the same navigation one level up. */}

      {/* Portal links */}
      {(isAdmin || isSeller) && (
        <div className="mb-6 space-y-2">
          {isAdmin && (
            <Link to="/admin" className="flex items-center justify-between border border-navy/20 bg-navy/5 p-3 transition-colors hover:bg-navy/10">
              <div className="flex items-center gap-2">
                <Star size={16} className="text-navy" fill="currentColor" />
                <span className="font-body text-sm font-semibold text-navy">Admin Panel</span>
              </div>
              <ChevronRight size={16} className="text-navy/50" />
            </Link>
          )}
          {isSeller && (
            <Link to="/seller" className="flex items-center justify-between border border-teal/20 bg-teal/5 p-3 transition-colors hover:bg-teal/10">
              <div className="flex items-center gap-2">
                <Briefcase size={16} className="text-teal" />
                <span className="font-body text-sm font-semibold text-teal">Seller Dashboard</span>
              </div>
              <ChevronRight size={16} className="text-teal/50" />
            </Link>
          )}
        </div>
      )}

      {/* Help & Policies */}
      <div className="mb-6">
        <h2 className="mb-3 font-display text-base font-bold text-ink md:text-lg">Help & Policies</h2>
        <div className="divide-y divide-border border border-border bg-white">
          {HELP_LINKS.map((link) => (
            <Link
              key={link.href}
              to={link.href}
              className="flex items-center justify-between px-4 py-3.5 transition-colors hover:bg-panel"
            >
              <div className="flex items-center gap-3">
                <link.icon size={17} className="text-muted" />
                <span className="font-body text-sm font-medium text-ink">{link.label}</span>
              </div>
              <ChevronRight size={16} className="text-gray-300" />
            </Link>
          ))}
        </div>
      </div>

      {/* Addresses section */}
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-display text-base font-bold text-ink md:text-lg">Saved Addresses</h2>
        <button
          onClick={() => {
            resetForm();
            setEditingId(null);
            setShowForm((s) => !s);
          }}
          className="flex items-center gap-1 rounded-full bg-pink px-3 py-1.5 font-body text-xs font-semibold text-white transition-colors hover:bg-pink/90"
        >
          <Plus size={14} />
          {showForm ? "Cancel" : "Add"}
        </button>
      </div>

      {/* Address form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="mb-6 space-y-4 border border-border bg-white p-4">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={detectLocation}
              disabled={detectingLocation}
              className="flex flex-1 items-center justify-center gap-1.5 border border-pink bg-pink/5 py-2.5 font-body text-xs font-semibold text-pink transition-colors hover:bg-pink/10 disabled:opacity-50"
            >
              {detectingLocation ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  Detecting...
                </>
              ) : (
                <>
                  <Crosshair size={14} />
                  Auto-detect Location
                </>
              )}
            </button>
            {form.lat && form.lng && (
              <button
                type="button"
                onClick={openMapPicker}
                className="flex items-center justify-center gap-1.5 border border-border bg-white px-3 py-2.5 font-body text-xs font-semibold text-muted transition-colors hover:bg-panel"
              >
                <Navigation size={14} />
                Map
              </button>
            )}
          </div>

          {locationError && (
            <p className="font-body text-xs text-pink">{locationError}</p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-body text-[11px] font-medium text-ink/70">Full name *</label>
              <input
                required
                value={form.full_name}
                onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))}
                className="w-full border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:border-ink"
              />
            </div>
            <div>
              <label className="mb-1 block font-body text-[11px] font-medium text-ink/70">Phone *</label>
              <PhoneInput
                required
                variant="square"
                value={form.phone}
                onChange={(phone) => setForm((f) => ({ ...f, phone }))}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-body text-[11px] font-medium text-ink/70">Address line 1 *</label>
            <input
              required
              value={form.line1}
              onChange={(e) => setForm((f) => ({ ...f, line1: e.target.value }))}
              className="w-full border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:border-ink"
            />
          </div>

          <div>
            <label className="mb-1 block font-body text-[11px] font-medium text-ink/70">Address line 2 (optional)</label>
            <input
              value={form.line2}
              onChange={(e) => setForm((f) => ({ ...f, line2: e.target.value }))}
              className="w-full border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:border-ink"
            />
          </div>

          <div>
            <label className="mb-1 block font-body text-[11px] font-medium text-ink/70">City *</label>
            <input
              required
              value={form.city}
              onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
              className="w-full border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:border-ink"
            />
          </div>

          {/* Country / Pincode / State / District — pincode drives the
              live lookup (India Post API); state + district auto-fill
              and stay editable in case the lookup is wrong/unavailable. */}
          <LocationFields
            variant="square"
            values={{
              country: form.country,
              state: form.state,
              district: form.district,
              pincode: form.pincode,
            }}
            onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
            onCityAutoFill={(city) => setForm((f) => (f.city.trim() ? f : { ...f, city }))}
          />

          <div>
            <label className="mb-1 block font-body text-[11px] font-medium text-ink/70">Landmark (optional)</label>
            <input
              placeholder="Nearby landmark for easier delivery"
              value={form.landmark}
              onChange={(e) => setForm((f) => ({ ...f, landmark: e.target.value }))}
              className="w-full border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:border-ink"
            />
          </div>

          <div>
            <label className="mb-2 block font-body text-[11px] font-medium text-ink/70">Address type</label>
            <div className="flex gap-2">
              {ADDRESS_TYPE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = form.address_type === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, address_type: opt.value }))}
                    className={`flex flex-1 items-center justify-center gap-1.5 border py-2 font-body text-xs font-semibold transition-colors ${
                      active
                        ? "border-pink bg-pink/5 text-pink"
                        : "border-border bg-white text-muted hover:bg-panel"
                    }`}
                  >
                    <Icon size={14} />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex items-center gap-2 font-body text-xs text-muted">
            <input
              type="checkbox"
              checked={form.is_default}
              onChange={(e) => setForm((f) => ({ ...f, is_default: e.target.checked }))}
              className="accent-pink"
            />
            Set as default address
          </label>

          <div className="flex gap-3 pt-1">
            <button
              type="submit"
              disabled={saving}
              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-pink py-2.5 font-body text-sm font-bold text-white transition-colors hover:bg-pink/90 disabled:opacity-50"
            >
              {saving && <Loader2 size={14} className="animate-spin" />}
              {editingId ? "Update Address" : "Save Address"}
            </button>
            <button
              type="button"
              onClick={() => { setShowForm(false); setEditingId(null); setLocationError(null); }}
              className="rounded-full border border-border px-5 py-2.5 font-body text-sm font-semibold text-muted transition-colors hover:bg-panel"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Address list */}
      {addresses.length === 0 ? (
        <div className="border border-border bg-white p-8 text-center">
          <MapPin size={32} className="mx-auto mb-3 text-gray-300" />
          <p className="font-body text-sm font-semibold text-muted">No saved addresses yet</p>
          <p className="mt-1 font-body text-xs text-gray-400">Add one to speed up checkout</p>
        </div>
      ) : (
        <div className="space-y-3">
          {addresses.map((addr) => (
            <div
              key={addr.id}
              className={`relative border p-4 ${
                addr.is_default ? "border-pink/30 bg-pink/5" : "border-border bg-white"
              }`}
            >
              {addr.is_default && (
                <span className="absolute right-3 top-3 flex items-center gap-0.5 font-body text-[10px] font-semibold text-pink">
                  <Star size={10} fill="currentColor" />
                  Default
                </span>
              )}

              <div className="mb-2 flex items-center gap-2">
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-body text-[10px] font-semibold ${
                  addr.address_type === "home" ? "bg-navy/10 text-navy" :
                  addr.address_type === "work" ? "bg-teal/10 text-teal" :
                  "bg-panel text-muted"
                }`}>
                  {addr.address_type === "home" && <Home size={10} />}
                  {addr.address_type === "work" && <Briefcase size={10} />}
                  {addr.address_type === "other" && <Building size={10} />}
                  {(addr.address_type || "home").charAt(0).toUpperCase() + (addr.address_type || "home").slice(1)}
                </span>
              </div>

              <p className="font-body text-sm font-semibold text-ink">{addr.full_name}</p>
              <p className="font-body text-xs text-muted">{addr.phone}</p>
              <p className="mt-1 font-body text-xs text-ink">
                {addr.line1}
                {addr.line2 && `, ${addr.line2}`}
              </p>
              <p className="font-body text-xs text-ink">
                {addr.city}, {addr.state} — {addr.pincode}
              </p>
              {addr.landmark && (
                <p className="mt-0.5 font-body text-[11px] text-muted">
                  Landmark: {addr.landmark}
                </p>
              )}
              {addr.lat && addr.lng && (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${addr.lat},${addr.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-body text-[10px] text-pink hover:underline"
                >
                  <MapPin size={10} />
                  View on map
                  <ExternalLink size={8} />
                </a>
              )}

              <div className="mt-3 flex flex-wrap gap-2">
                {!addr.is_default && (
                  <button
                    onClick={() => handleSetDefault(addr.id)}
                    className="rounded-full border border-border px-3 py-1 font-body text-[10px] font-semibold text-muted transition-colors hover:bg-panel"
                  >
                    Set Default
                  </button>
                )}
                <button
                  onClick={() => startEdit(addr)}
                  className="rounded-full border border-border px-3 py-1 font-body text-[10px] font-semibold text-muted transition-colors hover:bg-panel"
                >
                  Edit
                </button>
                <button
                  onClick={() => setDeleteTarget(addr.id)}
                  className="ml-auto rounded-full p-1.5 text-gray-400 transition-colors hover:bg-pink/10 hover:text-pink"
                  aria-label="Delete address"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Seller CTA */}
      {!isSeller && (
        <div className="mt-8 border border-border bg-panel p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-body text-sm font-semibold text-ink">Become a local seller</p>
              <p className="font-body text-xs text-muted">Reach customers across India</p>
            </div>
            <Link
              to="/seller/register"
              className="flex items-center gap-1 rounded-full bg-pink px-4 py-2 font-body text-xs font-semibold text-white transition-colors hover:bg-pink/90"
            >
              Start Selling
              <ChevronRight size={14} />
            </Link>
          </div>
        </div>
      )}

      {/* Sign out */}
      <button
        onClick={handleLogout}
        className="mt-8 flex w-full items-center justify-center gap-2 rounded-full border border-pink/30 bg-pink/5 py-3 font-body text-sm font-bold text-pink transition-colors hover:bg-pink/10"
      >
        <LogOut size={16} />
        Sign Out
      </button>

      <ConfirmModal
        isOpen={!!deleteTarget}
        title="Delete Address"
        message="Are you sure you want to remove this address? This action cannot be undone."
        confirmLabel="Delete"
        cancelLabel="Keep"
        danger
        onConfirm={() => deleteTarget && handleDelete(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
