import { friendlyError } from "../lib/errorMessage";
import { useState } from "react";
import { useNavigate, useLocation, Link } from "react-router-dom";
import { supabase } from "../lib/supabaseClient";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { useLocation as useDeliveryLocation } from "../context/LocationContext";
import { usePendingActionExecutor } from "../hooks/usePendingActionExecutor";
import { Store, Eye, EyeOff, Loader2, ShieldCheck, Smartphone, Mail } from "lucide-react";
import PhoneInput, { isPhoneIncomplete } from "../components/PhoneInput";

type Mode = "signin" | "signup" | "forgot";
type AuthMethod = "password" | "phone";

/** Phone OTP sign-in is switched off until SMS is set up. */
const PHONE_LOGIN_ENABLED = false;

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const { location: deliveryLocation } = useDeliveryLocation();
  const { refreshUser } = useAuth();
  const { executePendingAction } = usePendingActionExecutor();

  const from = (location.state as any)?.from || "/account";

  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [mode, setMode] = useState<Mode>("signin");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [signupMsg, setSignupMsg] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);
  // Set when a signin attempt 404s (no account for this email) — renders
  // a "go sign up" prompt instead of a dead-end error message.
  const [noAccountEmail, setNoAccountEmail] = useState<string | null>(null);
  // Set when a signup attempt finds the email already registered —
  // renders a "sign in instead" prompt.
  const [existingAccountEmail, setExistingAccountEmail] = useState<string | null>(null);

  // Trusted-device OTP step — only reached on signin, only when this
  // browser doesn't already carry a valid trusted-device cookie. See
  // backend/app/routers/auth.py for the full flow this talks to.
  const [otpStep, setOtpStep] = useState(false);
  const [loginId, setLoginId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");

  // Phone OTP — a separate, self-contained path from the password flow
  // above. Supabase's own signInWithOtp/verifyOtp handle everything: one
  // number, one code, and it transparently covers BOTH signin (existing
  // phone) and signup (first time this phone number is seen) — there's no
  // separate "create account" step to run for phone auth.
  const [authMethod, setAuthMethod] = useState<AuthMethod>("password");
  const [phone, setPhone] = useState("");
  const [phoneOtpSent, setPhoneOtpSent] = useState(false);
  const [phoneOtp, setPhoneOtp] = useState("");
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  const toE164 = (raw: string) => {
    const digits = raw.replace(/\D/g, "");
    if (digits.length === 10) return `+91${digits}`;
    if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
    return `+${digits}`;
  };

  const handleSendPhoneOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneError(null);
    setPhoneLoading(true);

    // Pre-flight duplicate check — see backend/app/routers/auth.py's
    // /check-contact docstring. Supabase's signInWithOtp below will
    // transparently sign into an EXISTING phone-identity, or silently
    // create a brand-new, disconnected one the first time this number
    // is seen. If some other account (typically an email/password
    // account) already has this exact number saved as its own contact
    // phone, letting that "create a new identity" path run would fork
    // the same person into two unrelated accounts. This check is what
    // catches that BEFORE it happens, rather than after.
    try {
      const check = await api.post("/auth/check-contact", { type: "phone", value: toE164(phone) });
      if (check.data?.conflict) {
        setPhoneError(
          "This number is already linked to an existing account. Please sign in with that account's email and password instead."
        );
        setPhoneLoading(false);
        return;
      }
    } catch {
      // Fails open deliberately: a broken duplicate-check must never be
      // the reason a legitimate phone sign-in gets stuck.
    }

    const { error: otpError } = await supabase.auth.signInWithOtp({ phone: toE164(phone) });
    setPhoneLoading(false);
    if (otpError) {
      setPhoneError(otpError.message);
      return;
    }
    setPhoneOtpSent(true);
  };

  const handleVerifyPhoneOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneError(null);
    setPhoneLoading(true);
    const { error: verifyError } = await supabase.auth.verifyOtp({
      phone: toE164(phone),
      token: phoneOtp,
      type: "sms",
    });
    setPhoneLoading(false);
    if (verifyError) {
      setPhoneError(verifyError.message);
      return;
    }
    // verifyOtp already set the session on the supabase-js client directly
    // — AuthContext's onAuthStateChange listener will pick it up on its
    // own, but we still refresh our local user object before continuing
    // so executePendingAction/navigate below see the logged-in state
    // immediately rather than racing the listener.
    await refreshUser();
    try {
      const executed = await executePendingAction();
      if (!executed) navigate(from, { replace: true });
    } catch (err: any) {
      const msg = friendlyError(err, "Could not complete your request");
      setPhoneError(`${msg}. Please try again manually.`);
    }
  };

  /**
   * Shared finish line for both the "trusted device, no OTP needed" path
   * and the "OTP verified" path — either way, we now have real Supabase
   * session tokens that the frontend SDK doesn't know about yet (they
   * came back from OUR backend, not from calling supabase-js directly),
   * so setSession() is what actually hydrates the app's auth state.
   */
  const completeLogin = async (accessToken: string, refreshToken: string) => {
    await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    await refreshUser();
    try {
      const executed = await executePendingAction();
      if (!executed) navigate(from, { replace: true });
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
          // No account for this email — offer the actual fix (switch to
          // signup with the email carried over) instead of just naming
          // the problem and leaving them to retype everything.
          // New email: switch to signup straight away, keeping the email.
          setError(null);
          setNoAccountEmail(null);
          setMode("signup");
          setSignupMsg("No account found for this email, so let's create one. Add your name and a password below.");
        } else {
          setError(friendlyError(err, "Sign in failed. Please try again."));
        }
      }
      setLoading(false);
      return;
    }

    if (mode === "signup") {
      if (!fullName.trim()) {
        setError("Please enter your name.");
        setLoading(false);
        return;
      }
      if (isPhoneIncomplete(phone)) {
        setError("Please enter a valid 10-digit phone number.");
        setLoading(false);
        return;
      }
      try {
        const phoneCheck = await api.post("/auth/check-contact", { type: "phone", value: toE164(phone) });
        if (phoneCheck.data?.conflict) {
          setError("This phone number is already linked to another account.");
          setLoading(false);
          return;
        }
      } catch {
        // Fails open, as with the email check below; the database also refuses duplicates.
      }

      // Duplicate-identity pre-check (see /check-contact's docstring).
      // Supabase's own signUp below already refuses a SECOND auth
      // identity for an email it already owns (handled further down via
      // the identities.length === 0 case) — what this catches is the
      // gap that leaves open: an email that isn't yet any account's
      // AUTH email, but that some OTHER account (e.g. a phone-only
      // account) has already saved as its own contact email in
      // profiles.email. Without this check, signUp would happily create
      // a brand-new, disconnected account for the same address.
      try {
        const check = await api.post("/auth/check-contact", { type: "email", value: email });
        if (check.data?.conflict) {
          setError("This email is already linked to another account.");
          setExistingAccountEmail(email);
          setLoading(false);
          return;
        }
      } catch {
        // Fails open — same reasoning as the phone check above.
      }

      // Signup itself is unchanged — still Supabase's own email
      // confirmation (a link, not a code). The trusted-device OTP system
      // above only applies to signing IN, not to creating an account.
      // full_name goes into user_metadata so the on_auth_user_created
      // trigger can copy it straight into profiles.full_name at signup —
      // see supabase/015_profile_creation_trigger.sql — instead of the
      // admin panel showing a blank name for every new signup.
      if (!deliveryLocation) {
        setError("Choose your delivery area first, using the location button at the top of the page. Then sign up.");
        setLoading(false);
        return;
      }
      const { data, error: authError } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName.trim(), phone: toE164(phone) } },
      });
      if (authError) {
        setError(authError.message);
        setLoading(false);
        return;
      }

      // Supabase's own anti-enumeration behavior on ITS signup endpoint:
      // when "Confirm email" is on and the email already belongs to a
      // confirmed account, signUp returns success with no error and no
      // session, but `identities` comes back empty — no new identity was
      // actually created. Without this check that response fell straight
      // into the "check your email to confirm" branch below, which is
      // simply false: no email is sent and no account was created, so an
      // existing user trying to sign up again was told to go check an
      // email that would never arrive.
      if (data.user && data.user.identities && data.user.identities.length === 0) {
        setError("An account already exists for this email.");
        setExistingAccountEmail(email);
        setLoading(false);
        return;
      }

      if (data.session) {
        await refreshUser();
        let pendingFailed = false;
        try {
          // Still run any action the visitor started before signing up
          // (e.g. add to cart), then always land on the home screen.
          await executePendingAction();
        } catch (err: any) {
          pendingFailed = true;
          const msg = friendlyError(err, "Could not complete your request");
          setError(`${msg}. Please try again manually.`);
        }
        setLoading(false);
        if (!pendingFailed) navigate("/", { replace: true });
        return;
      }

      setSignupMsg("Account created — check your email to confirm, then sign in. We'll remember what you were doing.");
      setMode("signin");
      setLoading(false);
      return;
    }

    // Forgot password
    const { error: authError } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setLoading(false);
    if (authError) setError(authError.message);
    else setResetSent(true);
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

  if (otpStep) {
    return (
      <div className="mx-auto max-w-sm px-4 py-8 md:py-16">
        <div className="mb-5 flex items-center gap-2">
          <ShieldCheck size={22} className="text-pink" />
          <h1 className="font-display text-xl font-bold text-ink md:text-2xl">Verify it's you</h1>
        </div>
        <p className="mb-5 font-body text-xs text-muted md:text-sm">
          We've emailed a 6-digit code to <span className="font-semibold text-ink">{email}</span>. This
          confirms this device — you won't need to do this again here unless you sign out or clear site data.
        </p>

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
            className="w-full rounded-lg border border-border px-3 py-3 text-center font-mono text-2xl tracking-[0.5em] text-ink outline-none focus:ring-2 focus:ring-pink/20"
          />

          {error && (
            <div className="rounded-xl bg-red-50 p-2.5 font-body text-xs text-pink md:text-sm">{error}</div>
          )}

          <button
            type="submit"
            disabled={loading || otpCode.length !== 6}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-pink py-2.5 font-body text-sm font-bold text-white transition-colors hover:bg-pink/90 disabled:opacity-50 md:py-3"
          >
            {loading && <Loader2 size={16} className="animate-spin" />}
            {loading ? "Verifying..." : "Verify & Sign In"}
          </button>

          <button
            type="button"
            onClick={() => {
              setOtpStep(false);
              setOtpCode("");
              setError(null);
            }}
            className="w-full font-body text-xs text-muted underline"
          >
            Back to sign in
          </button>
        </form>
      </div>
    );
  }

  if (authMethod === "phone") {
    return (
      <div className="mx-auto max-w-sm px-4 py-8 md:py-16">
        <h1 className="mb-1 font-display text-xl font-bold text-ink md:mb-2 md:text-2xl">
          {phoneOtpSent ? "Enter the code" : "Continue with phone"}
        </h1>
        <p className="mb-5 font-body text-xs text-muted md:mb-6 md:text-sm">
          {phoneOtpSent
            ? <>We've sent a 6-digit code to <span className="font-semibold text-ink">{phone}</span>.</>
            : "We'll text you a one-time code. New here? This creates your account automatically."}
        </p>

        <form onSubmit={phoneOtpSent ? handleVerifyPhoneOtp : handleSendPhoneOtp} className="space-y-3">
          {!phoneOtpSent ? (
            <input
              type="tel"
              inputMode="tel"
              required
              autoFocus
              placeholder="10-digit mobile number"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full rounded-lg border border-border px-3 py-2.5 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
            />
          ) : (
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              autoFocus
              placeholder="000000"
              value={phoneOtp}
              onChange={(e) => setPhoneOtp(e.target.value.replace(/\D/g, ""))}
              className="w-full rounded-lg border border-border px-3 py-3 text-center font-mono text-2xl tracking-[0.5em] text-ink outline-none focus:ring-2 focus:ring-pink/20"
            />
          )}

          {phoneError && (
            <div className="rounded-xl bg-red-50 p-2.5 font-body text-xs text-pink md:text-sm">{phoneError}</div>
          )}

          <button
            type="submit"
            disabled={phoneLoading || (phoneOtpSent && phoneOtp.length !== 6)}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-pink py-2.5 font-body text-sm font-bold text-white transition-colors hover:bg-pink/90 disabled:opacity-50 md:py-3"
          >
            {phoneLoading && <Loader2 size={16} className="animate-spin" />}
            {phoneLoading ? "Please wait..." : phoneOtpSent ? "Verify & continue" : "Send code"}
          </button>

          <div className="flex flex-col gap-2 pt-1 text-center">
            {phoneOtpSent && (
              <button
                type="button"
                onClick={() => {
                  setPhoneOtpSent(false);
                  setPhoneOtp("");
                  setPhoneError(null);
                }}
                className="font-body text-xs text-muted underline"
              >
                Use a different number
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setAuthMethod("password");
                setPhoneOtpSent(false);
                setPhoneOtp("");
                setPhoneError(null);
              }}
              className="flex items-center justify-center gap-1 font-body text-xs text-muted underline"
            >
              <Mail size={12} /> Use email & password instead
            </button>
          </div>
        </form>
      </div>
    );
  }

  const heading =
    mode === "signin" ? "Welcome back" : mode === "signup" ? "Create account" : "Reset password";

  return (
    <div className="mx-auto max-w-sm px-4 py-8 md:py-16">
      <h1 className="mb-1 font-display text-xl font-bold text-ink md:mb-2 md:text-2xl">{heading}</h1>
      <p className="mb-5 font-body text-xs text-muted md:mb-6 md:text-sm">
        {mode === "signin"
          ? "Sign in to your JP's Best in Town account."
          : mode === "signup"
          ? "Join JP's Best in Town for local food and everyday essentials."
          : "We'll email you a link to set a new password."}
      </p>

      {signupMsg && (
        <div className="mb-4 rounded-xl bg-green-50 p-3 font-body text-xs text-green-700 md:text-sm">
          {signupMsg}
        </div>
      )}

      {mode === "forgot" && resetSent ? (
        <div>
          <div className="rounded-xl bg-gray-50 p-3 font-body text-xs text-ink md:text-sm">
            Check your inbox for the password reset link.
          </div>
          <button
            type="button"
            onClick={() => {
              setMode("signin");
              setResetSent(false);
            }}
            className="mt-4 w-full font-body text-xs text-muted underline"
          >
            Back to sign in
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === "signup" && (
            <input
              type="text"
              required
              placeholder="Full name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-lg border border-border px-3 py-2.5 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
            />
          )}
          {mode === "signup" && (
            <PhoneInput value={phone} onChange={(v) => setPhone(v)} variant="rounded" />
          )}
          <input
            type="email"
            required
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-lg border border-border px-3 py-2.5 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
          />

          {mode !== "forgot" && (
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                required
                minLength={6}
                placeholder="Password (min 6 chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-border px-3 py-2.5 pr-10 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-red-50 p-2.5 font-body text-xs text-pink md:text-sm">
              {error}
            </div>
          )}

          {noAccountEmail && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-red-50 p-2.5 font-body text-xs text-pink md:text-sm">
              <span>No account found for {noAccountEmail}.</span>
              <button
                type="button"
                onClick={() => {
                  setMode("signup");
                  setNoAccountEmail(null);
                  setError(null);
                }}
                className="shrink-0 whitespace-nowrap font-bold underline"
              >
                Sign up
              </button>
            </div>
          )}

          {existingAccountEmail && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-red-50 p-2.5 font-body text-xs text-pink md:text-sm">
              <span>{existingAccountEmail} is already registered.</span>
              <button
                type="button"
                onClick={() => {
                  setMode("signin");
                  setExistingAccountEmail(null);
                  setError(null);
                }}
                className="shrink-0 whitespace-nowrap font-bold underline"
              >
                Sign in
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-pink py-2.5 font-body text-sm font-bold text-white transition-colors hover:bg-pink/90 disabled:opacity-50 md:py-3"
          >
            {loading && <Loader2 size={16} className="animate-spin" />}
            {loading
              ? "Please wait..."
              : mode === "signin"
              ? "Sign in"
              : mode === "signup"
              ? "Create account"
              : "Send reset link"}
          </button>

          <div className="flex flex-col gap-2 pt-1 text-center">
            {mode === "signin" && (
              <button
                type="button"
                onClick={() => {
                  setMode("forgot");
                  setError(null);
                }}
                className="font-body text-xs text-muted underline"
              >
                Forgot password?
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMode(mode === "signup" ? "signin" : "signup");
                setError(null);
                setSignupMsg(null);
              }}
              className="font-body text-xs text-muted underline"
            >
              {mode === "signup" ? "Already have an account? Sign in" : "New here? Create an account"}
            </button>

            {/* Phone login is hidden for launch. To re-enable, set PHONE_LOGIN_ENABLED to true. */}
            {PHONE_LOGIN_ENABLED && mode !== "forgot" && (
              <button
                type="button"
                onClick={() => {
                  setAuthMethod("phone");
                  setError(null);
                  setSignupMsg(null);
                }}
                className="flex items-center justify-center gap-1 font-body text-xs text-muted underline"
              >
                <Smartphone size={12} /> Continue with phone instead
              </button>
            )}
          </div>
        </form>
      )}

      {/* Become a seller CTA */}
      <div className="mt-8 rounded-xl border border-gray-100 bg-gray-50 p-4 text-center">
        <Store size={20} className="mx-auto mb-2 text-pink" />
        <p className="mb-1 font-body text-xs font-semibold text-gray-700 md:text-sm">Want to sell with JP's Best in Town?</p>
        <p className="mb-3 font-body text-[11px] text-gray-400 md:text-xs">Join our local food marketplace</p>
        <Link
          to="/seller/register"
          className="inline-block rounded-full border border-pink px-4 py-1.5 font-body text-xs font-semibold text-pink transition-colors hover:bg-pink hover:text-white md:text-sm"
        >
          Become a Seller
        </Link>
      </div>
    </div>
  );
}
