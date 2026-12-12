from fastapi import APIRouter

from app.core.storefront import (
    BESTSELLER_SIZE,
    HOME_PRODUCT_SELECT,
    RAIL_SIZE,
    count_sellable_by_category,
    fetch_active_categories,
    fetch_sellable_products,
    product_card,
    public_category,
)

router = APIRouter()


@router.get("")
def get_home():
    """Everything the home page needs in one response.

    Shape::

        {
          "categories": [Category, ...],      # active, sort_order order
          "bestsellers": [Product, ...],      # <= 12, is_bestseller=true
          "rails": [                          # one per show_on_home category
            {"category": Category, "products": [Product, ...]}   # <= 12 each
          ]
        }

    Category = id, name, slug, image_url, tagline, accent_color, sort_order,
    product_count (active, approved, in-stock products).
    Product  = the public product fields (id, slug, title, mrp, sale_price,
    discount_percent, stock_remaining, is_bestseller, ...) plus product_images.

    Bestsellers and each rail are bestseller-first, then newest. Only products
    a customer can buy right now appear, and nothing from a hidden (inactive)
    category appears. A category with show_on_home=true but no sellable
    products still gets a rail, with an empty products list.

    Query cost: two SELECTs in total (active categories, then all sellable
    products with their images), grouped in memory. Nothing per category.
    """
    categories = fetch_active_categories()
    products = fetch_sellable_products(HOME_PRODUCT_SELECT)

    by_category: dict[str, list[dict]] = {}
    for p in products:
        by_category.setdefault(p.get("category_id"), []).append(p)
    counts = {cid: len(items) for cid, items in by_category.items() if cid}

    active_ids = {c["id"] for c in categories}
    # A hidden category hides its products everywhere on the home page, so
    # bestsellers are limited to products in active categories too.
    bestsellers = [
        product_card(p)
        for p in products
        if p.get("is_bestseller") and p.get("category_id") in active_ids
    ][:BESTSELLER_SIZE]
    rails = [
        {
            "category": public_category(c, counts),
            "products": [product_card(p) for p in by_category.get(c["id"], [])[:RAIL_SIZE]],
        }
        for c in categories
        if c.get("show_on_home")
    ]
    return {
        "categories": [public_category(c, counts) for c in categories],
        "bestsellers": bestsellers,
        "rails": rails,
    }
