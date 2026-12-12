import re
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core.service_area import locate, locate_detail
from app.core.ola_maps import OlaMapsError, lookup_pincode, reverse_geocode, search_places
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


@router.get("/geo/search")
def geo_search(q: str):
    """Address search for the location picker (Ola Maps, key kept on the server)."""
    q = (q or "").strip()
    if len(q) < 3:
        return {"items": []}
    try:
        return {"items": search_places(q)}
    except OlaMapsError as e:
        raise HTTPException(502, str(e))


@router.get("/geo/reverse")
def geo_reverse(lat: float, lng: float):
    """Turn a map point into a readable address and PIN code."""
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise HTTPException(400, "Invalid coordinates")
    try:
        return reverse_geocode(lat, lng)
    except OlaMapsError as e:
        raise HTTPException(502, str(e))


@router.get("/geo/pincode")
def geo_pincode(pin: str):
    """Fill district, state and city from a 6-digit PIN (Ola Maps)."""
    if not re.fullmatch(r"\d{6}", pin or ""):
        return {}
    try:
        return lookup_pincode(pin)
    except OlaMapsError:
        return {}
