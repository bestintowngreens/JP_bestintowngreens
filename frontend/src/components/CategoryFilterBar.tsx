import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";
import {
  DEFAULT_FILTERS,
  DIETARY_OPTIONS,
  DISCOUNT_OPTIONS,
  SORT_OPTIONS,
  countActiveFilters,
  describePrice,
  type DietaryValue,
  type DiscountValue,
  type ProductFilters,
  type SortValue,
} from "../lib/productFilters";

const DESKTOP_QUERY = "(min-width: 768px)";

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== "undefined" && window.matchMedia(DESKTOP_QUERY).matches
  );
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
}

type PanelKey = "sort" | "dietary" | "discount" | "price";

const PANEL_TITLES: Record<PanelKey, string> = {
  sort: "Sort by",
  dietary: "Dietary",
  discount: "Discount",
  price: "Price",
};

interface CategoryFilterBarProps {
  filters: ProductFilters;
  onChange: (patch: Partial<ProductFilters>) => void;
  onClear: () => void;
}

/**
 * Horizontal chips. Desktop: each chip opens a popover anchored to it.
 * Mobile: each chip opens a bottom sheet with Apply. Both commit the same way,
 * through one Apply button, so the URL only changes on an explicit apply.
 * The in-stock chip is a plain toggle and applies immediately.
 */
export default function CategoryFilterBar({ filters, onChange, onClear }: CategoryFilterBarProps) {
  const [openPanel, setOpenPanel] = useState<PanelKey | null>(null);
  const isDesktop = useIsDesktop();
  const activeCount = countActiveFilters(filters);

  useEffect(() => {
    if (!openPanel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPanel(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openPanel]);

  // Switching between phone and desktop layouts closes any open panel.
  useEffect(() => {
    setOpenPanel(null);
  }, [isDesktop]);

  const close = () => setOpenPanel(null);
  const apply = (patch: Partial<ProductFilters>) => {
    onChange(patch);
    close();
  };

  const sortShort = SORT_OPTIONS.find((o) => o.value === filters.sort)?.short ?? "Sort";
  const dietaryLabel = DIETARY_OPTIONS.find((o) => o.value === filters.dietary)?.label;
  const priceLabel = describePrice(filters);

  const chipBase =
    "flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 font-body text-xs font-semibold transition-colors";
  const chipOn = "border-brand-green bg-brand-green text-white";
  const chipOff = "border-brand-line bg-white text-brand-ink hover:border-brand-ink";

  const renderPanel = (key: PanelKey) => (
    <PanelForm
      key={key}
      panel={key}
      filters={filters}
      onApply={apply}
      onCancel={close}
      variant={isDesktop ? "popover" : "sheet"}
    />
  );

  const chip = (key: PanelKey, label: string, active: boolean) => (
    <div className="relative md:shrink-0">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={openPanel === key}
        onClick={() => setOpenPanel(openPanel === key ? null : key)}
        className={`${chipBase} ${active ? chipOn : chipOff}`}
      >
        {label}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {isDesktop && openPanel === key && (
        <div
          role="dialog"
          aria-label={PANEL_TITLES[key]}
          className="absolute left-0 top-full z-30 mt-2 w-72 rounded-card border border-brand-line bg-white p-4 shadow-xl"
        >
          {renderPanel(key)}
        </div>
      )}
    </div>
  );

  const sheetOpen = !isDesktop && openPanel !== null;
  const sheetKey = openPanel;

  return (
    <div>
      <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 scrollbar-hide md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
        {chip(
          "sort",
          filters.sort === "relevance" ? "Sort" : `Sort: ${sortShort}`,
          filters.sort !== "relevance"
        )}
        {chip("dietary", dietaryLabel ?? "Dietary", !!filters.dietary)}
        <button
          type="button"
          aria-pressed={filters.inStock}
          onClick={() => onChange({ inStock: !filters.inStock })}
          className={`${chipBase} ${filters.inStock ? chipOn : chipOff}`}
        >
          In stock
        </button>
        {chip(
          "discount",
          filters.minDiscount ? `${filters.minDiscount}% or more` : "Discount",
          !!filters.minDiscount
        )}
        {chip("price", priceLabel ?? "Price", priceLabel !== null)}
        {activeCount > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="shrink-0 whitespace-nowrap px-2 py-1.5 font-body text-xs font-semibold text-brand-green underline-offset-2 hover:underline"
          >
            Clear all
          </button>
        )}
      </div>

      {/* Desktop: click outside a popover closes it. */}
      {isDesktop && openPanel && <div className="fixed inset-0 z-20" onClick={close} aria-hidden="true" />}

      {sheetOpen &&
        sheetKey &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={close}>
            <div
              role="dialog"
              aria-modal="true"
              aria-label={PANEL_TITLES[sheetKey]}
              className="flex max-h-[85vh] w-full flex-col rounded-t-card bg-white"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-brand-line px-4 py-3">
                <h2 className="font-display text-sm font-bold text-brand-ink">{PANEL_TITLES[sheetKey]}</h2>
                <button type="button" onClick={close} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/5">
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              {renderPanel(sheetKey)}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

interface PanelFormProps {
  panel: PanelKey;
  filters: ProductFilters;
  onApply: (patch: Partial<ProductFilters>) => void;
  onCancel: () => void;
  variant: "popover" | "sheet";
}

/** Holds a draft copy of one facet; nothing reaches the URL until Apply. */
function PanelForm({ panel, filters, onApply, onCancel, variant }: PanelFormProps) {
  const [sort, setSort] = useState<SortValue>(filters.sort);
  const [dietary, setDietary] = useState<DietaryValue | null>(filters.dietary);
  const [discount, setDiscount] = useState<DiscountValue | null>(filters.minDiscount);
  const [minText, setMinText] = useState(filters.minPrice !== null ? String(filters.minPrice) : "");
  const [maxText, setMaxText] = useState(filters.maxPrice !== null ? String(filters.maxPrice) : "");

  const minValue = minText.trim() === "" ? null : Number(minText);
  const maxValue = maxText.trim() === "" ? null : Number(maxText);
  const priceInvalid =
    (minValue !== null && (!Number.isFinite(minValue) || minValue < 0)) ||
    (maxValue !== null && (!Number.isFinite(maxValue) || maxValue < 0)) ||
    (minValue !== null && maxValue !== null && minValue > maxValue);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (panel === "sort") onApply({ sort });
    if (panel === "dietary") onApply({ dietary });
    if (panel === "discount") onApply({ minDiscount: discount });
    if (panel === "price") {
      if (priceInvalid) return;
      onApply({ minPrice: minValue, maxPrice: maxValue });
    }
  };

  // Reset puts this one facet back to its default and applies it straight away.
  const reset = () => {
    if (panel === "sort") onApply({ sort: DEFAULT_FILTERS.sort });
    if (panel === "dietary") onApply({ dietary: null });
    if (panel === "discount") onApply({ minDiscount: null });
    if (panel === "price") onApply({ minPrice: null, maxPrice: null });
  };

  const radioRow = (name: string, checked: boolean, onSelect: () => void, label: string) => (
    <label key={label} className="flex cursor-pointer items-center justify-between gap-3 border-b border-brand-line py-3 font-body text-sm text-brand-ink last:border-b-0">
      <span>{label}</span>
      <input type="radio" name={name} checked={checked} onChange={onSelect} className="h-4 w-4 accent-brand-green" />
    </label>
  );

  const body = (
    <>
      {panel === "sort" && (
        <div>
          {SORT_OPTIONS.map((o) => radioRow("sort", sort === o.value, () => setSort(o.value), o.label))}
        </div>
      )}
      {panel === "dietary" && (
        <div>
          {radioRow("dietary", dietary === null, () => setDietary(null), "Any")}
          {DIETARY_OPTIONS.map((o) => radioRow("dietary", dietary === o.value, () => setDietary(o.value), o.label))}
        </div>
      )}
      {panel === "discount" && (
        <div>
          {radioRow("discount", discount === null, () => setDiscount(null), "Any discount")}
          {DISCOUNT_OPTIONS.map((d) =>
            radioRow("discount", discount === d, () => setDiscount(d), `${d}% or more`)
          )}
        </div>
      )}
      {panel === "price" && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 font-body text-xs font-semibold text-brand-ink">
              Min (₹)
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={minText}
                onChange={(e) => setMinText(e.target.value)}
                className="rounded-lg border border-brand-line px-3 py-2 font-body text-sm outline-none focus:border-brand-green"
              />
            </label>
            <label className="flex flex-col gap-1 font-body text-xs font-semibold text-brand-ink">
              Max (₹)
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={maxText}
                onChange={(e) => setMaxText(e.target.value)}
                className="rounded-lg border border-brand-line px-3 py-2 font-body text-sm outline-none focus:border-brand-green"
              />
            </label>
          </div>
          {priceInvalid && (
            <p role="alert" className="font-body text-xs font-semibold text-red-600">
              Min price must be a number no higher than the max price.
            </p>
          )}
        </div>
      )}
    </>
  );

  const footer = (
    <div className="flex items-center justify-between gap-3">
      <button type="button" onClick={reset} className="font-body text-sm font-semibold text-brand-green hover:underline">
        Reset
      </button>
      <div className="flex gap-2">
        {variant === "popover" && (
          <button type="button" onClick={onCancel} className="rounded-lg border border-brand-line px-3 py-2 font-body text-sm font-semibold text-brand-ink">
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={panel === "price" && priceInvalid}
          className="rounded-lg bg-brand-green px-4 py-2 font-body text-sm font-bold text-white disabled:opacity-40"
        >
          Apply
        </button>
      </div>
    </div>
  );

  if (variant === "popover") {
    return (
      <form onSubmit={submit}>
        {body}
        <div className="mt-4">{footer}</div>
      </form>
    );
  }
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">{body}</div>
      <div className="border-t border-brand-line p-4">{footer}</div>
    </form>
  );
}

