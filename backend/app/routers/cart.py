from fastapi import APIRouter, Depends, HTTPException
from app.core.config import settings
from pydantic import BaseModel, Field
from app.core.supabase_client import get_supabase
from app.core.auth import get_current_user_id
from app.core.product_visibility import is_publicly_visible

router = APIRouter()


class CartItemIn(BaseModel):
    product_id: str
    quantity: int = Field(default=1, ge=1)


def _check_line_cap(qty: int) -> None:
    """Same per-line ceiling the checkout enforces (settings.MAX_QTY_PER_LINE),
    applied here too so a customer is told when they add the item, not for the
    first time on the payment page."""
    if qty > settings.MAX_QTY_PER_LINE:
        raise HTTPException(400, f"You can order at most {settings.MAX_QTY_PER_LINE} of one item at a time")


def _available_stock(sb, product_id: str) -> int:
    """Live stock for a product (products.stock_remaining). The cart only
    reads it; reservations at checkout are what decrement it."""
    product = sb.table("products").select("stock_remaining").eq("id", product_id).maybe_single().execute()
    return product.data["stock_remaining"] if product.data else 0


def _resolve_purchasable(sb, product_id: str) -> int:
    """Validates that a product is something a customer may buy right now and
    returns how many packs are available.

    - the product must exist and pass the SAME public-visibility rule as
      the storefront (active + approved) — a hidden product can't be added
      by calling the API directly with its id
    """
    product = (
        sb.table("products")
        .select("id, is_active, approval_status, stock_remaining")
        .eq("id", product_id)
        .maybe_single()
        .execute()
    )
    if not product or not is_publicly_visible(product.data):
        raise HTTPException(404, "Product not found")
    return product.data["stock_remaining"] or 0


@router.get("")
def get_cart(user_id: str = Depends(get_current_user_id)):
    sb = get_supabase()
    res = (
        sb.table("cart_items")
        .select(
            "*, products(title, slug, sale_price, mrp, stock_remaining, seller_id, unit_label, pack_size, "
            "shipping_charge, product_images(url, is_primary))"
        )
        .eq("user_id", user_id)
        .execute()
    )
    return res.data


@router.post("")
def add_to_cart(item: CartItemIn, user_id: str = Depends(get_current_user_id)):
    sb = get_supabase()

    available = _resolve_purchasable(sb, item.product_id)
    if available < 1:
        raise HTTPException(400, "This item is currently out of stock")

    existing = (
        sb.table("cart_items")
        .select("id, quantity")
        .eq("user_id", user_id)
        .eq("product_id", item.product_id)
        .execute()
    )
    if existing.data:
        row = existing.data[0]
        new_qty = row["quantity"] + item.quantity
        _check_line_cap(new_qty)
        if new_qty > available:
            raise HTTPException(400, f"Only {available} left in stock — you already have {row['quantity']} in your cart")
        # Write the FINAL quantity (existing + requested), never the requested amount alone.
        res = sb.table("cart_items").update({"quantity": new_qty}).eq("id", row["id"]).execute()
    else:
        _check_line_cap(item.quantity)
        if item.quantity > available:
            raise HTTPException(400, f"Only {available} left in stock")
        payload = {"user_id": user_id, "product_id": item.product_id, "quantity": item.quantity}
        res = sb.table("cart_items").insert(payload).execute()

    return res.data


@router.patch("/{item_id}")
def update_quantity(item_id: str, quantity: int, user_id: str = Depends(get_current_user_id)):
    if quantity < 1:
        raise HTTPException(400, "Quantity must be at least 1 — use the delete endpoint to remove an item")

    sb = get_supabase()
    cart_item = sb.table("cart_items").select("product_id, quantity").eq("id", item_id).eq("user_id", user_id).maybe_single().execute()
    if not cart_item or not cart_item.data:
        raise HTTPException(404, "Cart item not found")

    if quantity > (cart_item.data.get("quantity") or 0):
        # Growing a line is a purchase decision: same visibility rules as
        # add-to-cart. Shrinking is always allowed.
        _check_line_cap(quantity)
        available = _resolve_purchasable(sb, cart_item.data["product_id"])
    else:
        available = _available_stock(sb, cart_item.data["product_id"])
    if quantity > available:
        raise HTTPException(400, f"Only {available} left in stock")

    res = (
        sb.table("cart_items")
        .update({"quantity": quantity})
        .eq("id", item_id)
        .eq("user_id", user_id)
        .execute()
    )
    return res.data


@router.delete("/{item_id}")
def remove_from_cart(item_id: str, user_id: str = Depends(get_current_user_id)):
    sb = get_supabase()
    sb.table("cart_items").delete().eq("id", item_id).eq("user_id", user_id).execute()
    return {"deleted": True}
