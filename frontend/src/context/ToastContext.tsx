import { createContext, useCallback, useContext, useState, ReactNode } from "react";
import { AlertCircle, CheckCircle2, X } from "lucide-react";

interface ToastEntry {
  id: number;
  message: string;
  type: "error" | "success";
}

interface ToastContextValue {
  /** Show a transient message. Use for failures that have nowhere else
   *  to appear on screen — e.g. a wishlist heart click, an "add to bag"
   *  from a product grid, anything that isn't inside a form with its
   *  own inline error banner. Prefer an inline message when the action
   *  already has one (forms, checkout) so the same failure isn't
   *  reported twice. */
  showToast: (message: string, type?: "error" | "success") => void;
}

const ToastContext = createContext<ToastContextValue>({ showToast: () => {} });

let idCounter = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((t) => t.filter((toast) => toast.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, type: "error" | "success" = "error") => {
      const id = ++idCounter;
      setToasts((t) => [...t, { id, message, type }]);
      setTimeout(() => dismiss(id), 5000);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-[100] flex flex-col items-center gap-2 px-4 md:top-4">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="alert"
            className={`pointer-events-auto flex w-full max-w-sm items-start gap-2 rounded-xl px-3.5 py-3 font-body text-sm shadow-lg ${
              t.type === "error" ? "bg-red-50 text-pink" : "bg-green-50 text-green-700"
            }`}
          >
            {t.type === "error" ? (
              <AlertCircle size={18} className="mt-0.5 shrink-0" />
            ) : (
              <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
            )}
            <span className="flex-1">{t.message}</span>
            <button
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss"
              className="shrink-0 opacity-60 hover:opacity-100"
            >
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
