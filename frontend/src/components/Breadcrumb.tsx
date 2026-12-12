import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

interface Crumb {
  label: string;
  href?: string;
}

interface BreadcrumbProps {
  crumbs: Crumb[];
}

export default function Breadcrumb({ crumbs }: BreadcrumbProps) {
  return (
    <nav aria-label="Breadcrumb" className="mb-4">
      <ol className="flex flex-wrap items-center gap-1.5 font-body text-xs text-gray-500">
        <li>
          <Link to="/" className="hover:text-pink transition-colors">
            Home
          </Link>
        </li>
        {crumbs.map((crumb, i) => (
          <li key={i} className="flex items-center gap-1.5">
            <ChevronRight size={12} className="text-gray-300" />
            {crumb.href ? (
              <Link
                to={crumb.href}
                className="hover:text-pink transition-colors capitalize"
              >
                {crumb.label}
              </Link>
            ) : (
              <span className="text-gray-800 font-medium capitalize">{crumb.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}