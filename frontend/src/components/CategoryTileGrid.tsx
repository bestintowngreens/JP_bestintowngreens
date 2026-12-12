import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Apple, Carrot, Cookie, CookingPot, ShoppingBasket } from "lucide-react";
import { api } from "../lib/api";
import { Category } from "../lib/types";

const FALLBACK: Category[] = [
  { id: "vegetables", name: "Vegetables", slug: "vegetables" },
  { id: "fruits", name: "Fruits", slug: "fruits" },
  { id: "groceries", name: "Groceries", slug: "groceries" },
  { id: "snacks", name: "Snacks", slug: "snacks" },
  { id: "moms-best", name: "Mom's Best", slug: "moms-best" },
];
const CATEGORY_ICON: Record<string, typeof Carrot> = {
  vegetables: Carrot,
  fruits: Apple,
  groceries: ShoppingBasket,
  snacks: Cookie,
  "moms-best": CookingPot,
};

interface CategoryTileGridProps {
  /** "rail" = one horizontally scrolling row (Home). "grid" = wrapping grid (Shop). */
  variant?: "rail" | "grid";
}

export default function CategoryTileGrid({ variant = "rail" }: CategoryTileGridProps) {
  const [categories, setCategories] = useState<Category[]>(FALLBACK);

  useEffect(() => {
    api.get<Category[]>("/categories")
      .then((res) => { if (res.data?.length) setCategories(res.data); })
      .catch(() => undefined);
  }, []);

  const listClass =
    variant === "grid"
      ? "grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-6"
      : "flex gap-3 overflow-x-auto pb-1 scrollbar-hide";

  return (
    <section className="py-3" aria-labelledby="shop-by-category-heading">
      <div className="mx-auto max-w-6xl px-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="shop-by-category-heading" className="font-body text-base font-bold text-brand-ink sm:text-lg">
            Shop by category
          </h2>
          {variant === "rail" && (
            <Link to="/shop" className="font-body text-sm font-semibold text-brand-green hover:underline">
              See all
            </Link>
          )}
        </div>
        <div className={listClass}>
          {categories.map((category) => {
            const Icon = CATEGORY_ICON[category.slug] || ShoppingBasket;
            return (
              <Link
                key={category.id}
                to={`/category/${category.slug}`}
                className={`group flex flex-col items-center gap-2 ${variant === "rail" ? "w-[78px] shrink-0" : ""}`}
              >
                <span className="flex h-[68px] w-[68px] items-center justify-center rounded-xl border border-brand-line bg-white text-brand-green transition-colors group-hover:bg-brand-yellow group-hover:text-brand-ink sm:h-[76px] sm:w-[76px]">
                  <Icon size={28} strokeWidth={1.8} aria-hidden="true" />
                </span>
                <span className="text-center font-body text-xs font-semibold leading-tight text-brand-ink">
                  {category.name}
                </span>
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}
