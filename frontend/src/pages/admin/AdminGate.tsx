import { useEffect, useState, ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabaseClient";
import { api } from "../../lib/api";
import { Loader2 } from "lucide-react";

type Status = "checking" | "ok" | "denied";

export default function AdminGate({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>("checking");

  useEffect(() => {
    const check = async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        navigate("/admin/login", { replace: true });
        return;
      }
      try {
        await api.get("/admin/categories");
        setStatus("ok");
      } catch {
        setStatus("denied");
      }
    };
    check();
  }, [navigate]);

  useEffect(() => {
    if (status === "denied") {
      const t = setTimeout(() => navigate("/", { replace: true }), 2000);
      return () => clearTimeout(t);
    }
  }, [status, navigate]);

  if (status === "checking") {
    return (
      <div className="flex h-screen items-center justify-center">
        <Loader2 size={24} className="animate-spin text-pink" />
      </div>
    );
  }

  if (status === "denied") {
    return (
      <div className="mx-auto max-w-sm px-4 py-16 text-center">
        <h1 className="mb-2 font-display text-xl font-bold text-ink">Access denied</h1>
        <p className="font-body text-sm text-muted">
          You don't have permission to view this page. Redirecting...
        </p>
      </div>
    );
  }

  return <>{children}</>;
}