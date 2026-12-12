import { LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";

// WHY THIS EXISTS: every list page's empty state was one flat sentence
// ("No products yet.", "No customers yet.") — true, but not helpful. An
// empty state is the one moment guaranteed to show up on day one of a
// real store (which is exactly where this one is right now), so it's
// worth it being a real "here's what to do next" moment instead of a
// dead end.
export default function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: { label: string; href: string };
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-border bg-white px-6 py-16 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-panel">
        <Icon size={22} className="text-muted" strokeWidth={1.75} />
      </div>
      <p className="font-body text-sm font-semibold text-ink">{title}</p>
      {description && <p className="mt-1 max-w-sm font-body text-xs text-muted">{description}</p>}
      {action && (
        <Link
          to={action.href}
          className="mt-4 rounded-full bg-ink px-4 py-2 font-body text-xs font-bold text-white hover:bg-ink/90"
        >
          {action.label}
        </Link>
      )}
    </div>
  );
}
