import { friendlyError } from "../../lib/errorMessage";
import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabaseClient";
import { api } from "../../lib/api";
import { Loader2, ShieldCheck } from "lucide-react";

/**
 * Admin sign-in used to call supabase.auth.signInWithPassword() directly
 * from the browser — completely bypassing the backend, meaning no rate
 * limiting, no OTP, no trusted-device concept at all for the single
 * highest-privilege account type in the system. This now goes through
 * backend/app/routers/auth.py's /admin-login + /verify-otp, the same
 * pending-session/OTP machinery customer login uses, with one
 * deliberate difference: admin logins NEVER get a "remembered device"
 * fast path (see 021_admin_login_hardening.sql) — every sign-in here
 * always requires a fresh 6-digit code emailed to the admin's address,
 * no matter how recently they last signed in on this same browser.
 */
export default function AdminLogin() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);

  const [otpStep, setOtpStep] = useState(false);
  const [loginId, setLoginId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");

  // If already logged in, verify role and redirect appropriately
  useEffect(() => {
    const checkSession = async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        setChecking(false);
        return;
      }
      try {
        await api.get("/admin/categories");
        // If we get here, user is an admin
        navigate("/admin", { replace: true });
      } catch {
        // Not an admin — sign them out and show login
        await supabase.auth.signOut();
        setChecking(false);
      }
    };
    checkSession();
  }, [navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post("/auth/admin-login", { email, password });
      // /admin-login always returns otp_required — see its docstring —
      // so there is no "else" branch here the way customer Login.tsx has.
      setLoginId(res.data.login_id);
      setOtpStep(true);
    } catch (err: any) {
      setError(friendlyError(err, "Sign in failed. Please try again."));
    } finally {
      setLoading(false);
    }
  };

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post("/auth/verify-otp", { login_id: loginId, otp_code: otpCode });
      await supabase.auth.setSession({
        access_token: res.data.access_token,
        refresh_token: res.data.refresh_token,
      });
      await api.get("/admin/categories");
      navigate("/admin", { replace: true });
    } catch (err: any) {
      if (err?.response?.status === 403) {
        // Passed the OTP but admin_users no longer contains this id —
        // see verify_otp's defense-in-depth re-check.
        await supabase.auth.signOut();
        setError("This account no longer has admin access.");
        setOtpStep(false);
        setOtpCode("");
      } else {
        setError(friendlyError(err, "Incorrect code. Please try again."));
      }
    } finally {
      setLoading(false);
    }
  };

  if (checking) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Loader2 size={24} className="animate-spin text-pink" />
      </div>
    );
  }

  if (otpStep) {
    return (
      <div className="mx-auto max-w-sm px-4 py-16">
        <div className="mb-5 flex items-center gap-2">
          <ShieldCheck size={22} className="text-pink" />
          <h1 className="font-display text-xl font-bold text-ink">Verify it's you</h1>
        </div>
        <p className="mb-5 font-body text-sm text-muted">
          We've emailed a 6-digit code to <span className="font-semibold text-ink">{email}</span>. Admin
          sign-in always requires this — there's no "remembered device" for admin accounts.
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
            className="w-full rounded-md border border-border px-3 py-3 text-center font-mono text-2xl tracking-[0.5em]"
          />
          {error && <p className="font-body text-sm text-pink">{error}</p>}
          <button
            type="submit"
            disabled={loading || otpCode.length !== 6}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-ink py-3 font-body text-sm font-bold text-white disabled:opacity-50"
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

  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <div className="mb-6 flex items-center gap-2 text-ink">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" />
        </svg>
        <span className="font-body text-xs font-bold uppercase tracking-wide text-muted">
          Store Administration
        </span>
      </div>
      <h1 className="mb-2 font-display text-2xl font-bold text-ink">Admin sign in</h1>
      <p className="mb-6 font-body text-sm text-muted">
        Sign in with your admin account email and password. You'll be asked for an emailed code
        every time — admin sign-in doesn't remember devices.
      </p>
      <form onSubmit={handleSubmit} className="space-y-3">
        <input
          type="email"
          required
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-md border border-border px-3 py-2.5 font-body text-sm"
        />
        <input
          type="password"
          required
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-md border border-border px-3 py-2.5 font-body text-sm"
        />
        {error && <p className="font-body text-sm text-pink">{error}</p>}
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-full bg-ink py-3 font-body text-sm font-bold text-white disabled:opacity-50"
        >
          {loading ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </div>
  );
}
