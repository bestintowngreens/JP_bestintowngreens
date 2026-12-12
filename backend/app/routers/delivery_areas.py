from fastapi import APIRouter

from app.core.supabase_client import get_supabase

router = APIRouter()


@router.get("")
def list_active_delivery_areas():
    """Public list of the PIN codes and localities we deliver to, managed in the
    admin Delivery Areas page. Only active PINs are returned."""
    sb = get_supabase()
    rows = (
        sb.table("serviceable_pincodes")
        .select("pincode, area_name, city")
        .eq("is_active", True)
        .order("city")
        .order("pincode")
        .execute()
        .data
    )
    return {"items": rows or []}
