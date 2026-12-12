import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabaseClient";
import { Eye, EyeOff, Loader2 } from "lucide-react";

export default function ResetPassword() {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const { error } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (error) setError(error.message);
    else setDone(true);
  };

  if (done) {
    return (
      <div className="mx-auto max-w-sm px-4 py-16 text-center">
        <div className="mb-4 rounded-xl bg-green-50 p-4">
          <p className="font-body text-sm font-semibold text-green-700">Password updated successfully</p>
        </div>
        <button
          onClick={() => navigate("/")}
          className="rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white transition-colors hover:bg-pink/90"
        >
          Continue shopping
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <h1 className="mb-2 font-display text-2xl font-bold text-ink">Set a new password</h1>
      <p className="mb-6 font-body text-sm text-muted">
        You followed a reset link — choose a new password below.
      </p>
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="relative">
          <input
            type={showPassword ? "text" : "password"}
            required
            minLength={6}
            placeholder="New password (min 6 characters)"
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
        {error && (
          <div className="rounded-xl bg-red-50 p-2.5 font-body text-sm text-pink">
            {error}
          </div>
        )}
        <button
          type="submit"
          disabled={loading}
          className="flex w-full items-center justify-center gap-2 rounded-full bg-pink py-3 font-body text-sm font-bold text-white transition-colors hover:bg-pink/90 disabled:opacity-50"
        >
          {loading && <Loader2 size={16} className="animate-spin" />}
          {loading ? "Saving..." : "Update password"}
        </button>
      </form>
    </div>
  );
}