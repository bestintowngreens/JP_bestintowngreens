import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { api } from "../lib/api";
import { Category } from "../lib/types";
import CategoryTileGrid, { CategoryTileGridSkeleton } from "./CategoryTileGrid";

interface MegaMenuProps {
  /** Desktop only: viewport y where the panel starts (the header's bottom edge). */
  top: number;
  onClose: () => void;
}

/**
 * "All categories" panel. Desktop: a dropdown under the header. Phone: a
 * full-screen sheet. Closes on Escape, on a tile tap, on a click outside
 * (desktop) and on route change (handled by StickyTopNav).
 */
export default function MegaMenu({ top, onClose }: MegaMenuProps) {
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api
      .get<Category[]>("/categories")
      .then((res) => setCategories(res.data || []))
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <div className="fixed inset-0 z-30 hidden md:block" onClick={onClose} aria-hidden="true" />
      <div
        id="all-categories-menu"
        role="region"
        aria-label="All categories"
        style={{ ["--menu-top" as string]: `${top}px` }}
        className="fixed inset-0 z-[60] flex flex-col md:z-40 overflow-y-auto bg-white md:inset-x-0 md:bottom-auto md:top-[var(--menu-top)] md:max-h-[75vh] md:border-b md:border-brand-line md:shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-brand-line px-4 py-3 md:mx-auto md:w-full md:max-w-[1800px] md:border-0 md:px-6 md:pt-5">
          <h2 className="font-display text-base font-bold text-brand-ink">All categories</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close categories"
            className="flex h-9 w-9 items-center justify-center rounded-full text-brand-ink hover:bg-black/5 md:hidden"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="p-4 md:mx-auto md:w-full md:max-w-[1800px] md:px-6 md:pb-6">
          {failed ? (
            <p className="font-body text-sm text-muted">Categories could not be loaded. Please try again.</p>
          ) : categories === null ? (
            <CategoryTileGridSkeleton />
          ) : (
            <CategoryTileGrid categories={categories} onNavigate={onClose} />
          )}
        </div>
      </div>
    </>
  );
}
