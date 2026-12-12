from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core.service_area import locate, locate_detail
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


class PointIn(BaseModel):
    lat: float
    lng: float


@router.post("/check")
def check_delivery_point(point: PointIn):
    """Is this map point inside a delivery service area? Used by the location
    picker before the customer can confirm a spot."""
    if not (-90 <= point.lat <= 90 and -180 <= point.lng <= 180):
        raise HTTPException(400, "Invalid coordinates")
    return locate(get_supabase(), point.lat, point.lng)


@router.post("/locate")
def locate_delivery_point(point: PointIn):
    """Location picker: serviceable or not, the three nearest localities, and how
    far outside the service area the point is."""
    if not (-90 <= point.lat <= 90 and -180 <= point.lng <= 180):
        raise HTTPException(400, "Invalid coordinates")
    return locate_detail(get_supabase(), point.lat, point.lng)
