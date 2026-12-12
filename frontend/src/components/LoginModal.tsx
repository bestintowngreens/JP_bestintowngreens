import { friendlyError } from "../lib/errorMessage";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabaseClient";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { usePendingActionExecutor } from "../hooks/usePendingActionExecutor";
import { X, ShoppingBag, Heart, MapPin, Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";

interface LoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  action: "cart" | "wishlist" | "buy" | "address" | "general";
}

const actionConfig = {
  cart: { icon: ShoppingBag, title: "Add to Cart", message: "Sign in to add items to your cart and save them for later." },
  wishlist: { icon: Heart, title: "Save to Wishlist", message: "Sign in to save your favorite items and shop them anytime." },
  buy: { icon: ShoppingBag, title: "Buy Now", message: "Sign in to proceed with checkout and track your order." },
  address: { icon: MapPin, title: "Save Address", message: "Sign in to save delivery addresses for faster checkout." },
  general: { icon: ShoppingBag, title: "Sign In Required", message: "Please sign in to continue." },
};

/**
 * Login as an overlay on the current page. Same trusted-device OTP
 * architecture as Login.tsx (see backend/app/routers/auth.py) — on a
 * recognized device, signs in immediately; on a new device, shows a
 * 6-digit code step right here in the modal before completing.
 */
export default function LoginModal({ isOpen, onClose, action }: LoginModalProps) {
  const navigate = useNavigate();
  const { refreshUser } = useAuth();
  const { executePendingAction } = usePendingActionExecutor();

  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [error, setError] = useState<string | null>(null);
  const [signupMsg, setSignupMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Same as Login.tsx — see comments there for why these exist.
  const [noAccountEmail, setNoAccountEmail] = useState<string | null>(null);
  const [existingAccountEmail, setExistingAccountEmail] = useState<string | null>(null);

  const [otpStep, setOtpStep] = useState(false);
  const [loginId, setLoginId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");

  const cfg = actionConfig[action];
  const Icon = cfg.icon;

  if (!isOpen) return null;

  const resetAndClose = () => {
    setOtpStep(false);
    setOtpCode("");
    setLoginId(null);
    setError(null);
    setNoAccountEmail(null);
    setExistingAccountEmail(null);
    onClose();
  };

  const completeLogin = async (accessToken: string, refreshToken: string) => {
    await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    await refreshUser();
    try {
      const executed = await executePendingAction();
      resetAndClose();
      if (!executed) return;
    } catch (err: any) {
      const msg = friendlyError(err, "Could not complete your request");
      setError(`${msg}. Please try again manually.`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSignupMsg(null);
    setNoAccountEmail(null);
    setExistingAccountEmail(null);
    setLoading(true);

    if (mode === "signin") {
      try {
        const res = await api.post("/auth/login", { email, password });
        if (res.data.otp_required) {
          setLoginId(res.data.login_id);
          setOtpStep(true);
        } else {
          await completeLogin(res.data.access_token, res.data.refresh_token);
        }
      } catch (err: any) {
        if (err?.response?.status === 404) {
          setNoAccountEmail(email);
        } else {
          setError(friendlyError(err, "Sign in failed. Please try again."));
        }
      }
      setLoading(false);
      return;
    }

    // signup — unchanged, still Supabase's own email confirmation.
    // full_name goes into user_metadata so the on_auth_user_created
    // trigger can copy it straight into profiles.full_name — see
    // supabase/015_profile_creation_trigger.sql. emailRedirectTo is
    // explicit for the same reason as Login.tsx's signup — otherwise the
    // confirmation link depends entirely on the Supabase dashboard's Site
    // URL, which was landing on a 404. See that file's comment for the
    // dashboard-side allow-list requirement.
    const { data, error: err } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: fullName.trim() || undefined },
        emailRedirectTo: `${window.location.origin}/?confirmed=1`,
      },
    });
    if (err) {
      setError(err.message);
      setLoading(false);
      return;
    }
    // See Login.tsx for why this check exists — Supabase returns a
    // "successful" empty-identities response for an already-registered
    // email instead of an error, which used to be misread here as a
    // brand new account and told the person to go check an email that
    // was never sent.
    if (data.user && data.user.identities && data.user.identities.length === 0) {
      setError("An account already exists for this email.");
      setExistingAccountEmail(email);
      setLoading(false);
      return;
    }
    if (data.session) {
      await completeLogin(data.session.access_token, data.session.refresh_token);
      setLoading(false);
      return;
    }
    setSignupMsg("Account created — check your email to confirm, then sign in. We'll remember what you were doing.");
    setMode("signin");
    setLoading(false);
  };

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post("/auth/verify-otp", { login_id: loginId, otp_code: otpCode });
      await completeLogin(res.data.access_token, res.data.refresh_token);
    } catch (err: any) {
      setError(friendlyError(err, "Incorrect code. Please try again."));
    }
    setLoading(false);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center px-4">
      <div className="absolute inset-0 bg-black/50" onClick={resetAndClose} />
      <div className="relative w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
        <button onClick={resetAndClose} className="absolute right-3 top-3 rounded-full p-1 text-gray-400 hover:bg-gray-100" aria-label="Close">
          <X size={18} />
        </button>

        {otpStep ? (
          <>
            <div className="mb-4 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-pink/10">
                <ShieldCheck size={22} className="text-pink" />
              </div>
              <h2 className="font-display text-lg font-bold text-ink">Verify it's you</h2>
              <p className="mt-1 font-body text-xs text-gray-500">
                We've emailed a 6-digit code to <span className="font-semibold text-ink">{email}</span>.
              </p>
            </div>

            <form onSubmit={handleOtpSubmit} className="space-y-3">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                autoFocus
                placeholder="000000"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                className="w-full rounded-lg border border-gray-200 px-3 py-3 text-center font-mono text-2xl tracking-[0.5em] outline-none focus:ring-2 focus:ring-pink/20"
              />
              {error && <p className="rounded bg-red-50 px-2 py-1.5 font-body text-xs text-red-600">{error}</p>}
              <button
                type="submit"
                disabled={loading || otpCode.length !== 6}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-pink py-2.5 font-body text-sm font-bold text-white hover:bg-pink/90 disabled:opacity-50"
              >
                {loading && <Loader2 size={16} className="animate-spin" />}
                {loading ? "Verifying..." : "Verify & Sign In"}
              </button>
              <button
                type="button"
                onClick={() => { setOtpStep(false); setOtpCode(""); setError(null); }}
                className="w-full font-body text-xs text-gray-500 underline"
              >
                Back to sign in
              </button>
            </form>
          </>
        ) : (
          <>
            <div className="mb-4 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-pink/10">
                <Icon size={22} className="text-pink" />
              </div>
              <h2 className="font-display text-lg font-bold text-ink">{cfg.title}</h2>
              <p className="mt-1 font-body text-xs text-gray-500">{cfg.message}</p>
            </div>

            {signupMsg && (
              <div className="mb-3 rounded-xl bg-green-50 p-2.5 font-body text-xs text-green-700">{signupMsg}</div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3">
              {mode === "signup" && (
                <input
                  type="text"
                  required
                  placeholder="Full name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-lg border border-gray-200 px-3 py-2.5 font-body text-sm outline-none focus:ring-2 focus:ring-pink/20"
                />
              )}
              <input
                type="email"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-gray-200 px-3 py-2.5 font-body text-sm outline-none focus:ring-2 focus:ring-pink/20"
              />
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={6}
                  placeholder="Password (min 6 chars)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-gray-200 px-3 py-2.5 pr-10 font-body text-sm outline-none focus:ring-2 focus:ring-pink/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {error && <p className="rounded bg-red-50 px-2 py-1.5 font-body text-xs text-red-600">{error}</p>}
              {noAccountEmail && (
                <div className="flex items-center justify-between gap-2 rounded bg-red-50 px-2 py-1.5 font-body text-xs text-red-600">
                  <span>No account found for {noAccountEmail}.</span>
                  <button
                    type="button"
                    onClick={() => { setMode("signup"); setNoAccountEmail(null); setError(null); }}
                    className="shrink-0 whitespace-nowrap font-bold underline"
                  >
                    Sign up
                  </button>
                </div>
              )}
              {existingAccountEmail && (
                <div className="flex items-center justify-between gap-2 rounded bg-red-50 px-2 py-1.5 font-body text-xs text-red-600">
                  <span>{existingAccountEmail} is already registered.</span>
                  <button
                    type="button"
                    onClick={() => { setMode("signin"); setExistingAccountEmail(null); setError(null); }}
                    className="shrink-0 whitespace-nowrap font-bold underline"
                  >
                    Sign in
                  </button>
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-pink py-2.5 font-body text-sm font-bold text-white hover:bg-pink/90 disabled:opacity-50"
              >
                {loading && <Loader2 size={16} className="animate-spin" />}
                {loading ? "Please wait..." : mode === "signin" ? "Sign In" : "Create Account"}
              </button>
            </form>

            <div className="mt-3 text-center">
              <button
                onClick={() => {
                  setMode(mode === "signin" ? "signup" : "signin");
                  setError(null);
                  setSignupMsg(null);
                  setNoAccountEmail(null);
                  setExistingAccountEmail(null);
                }}
                className="font-body text-xs text-gray-500 underline"
              >
                {mode === "signin" ? "New here? Create an account" : "Already have an account? Sign in"}
              </button>
            </div>

            <div className="mt-4 border-t pt-3 text-center">
              <button
                onClick={() => { resetAndClose(); navigate("/login"); }}
                className="font-body text-xs text-pink hover:underline"
              >
                Go to full login page →
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
