import re

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core.osm_geo import MapLookupError, lookup_pincode, reverse_geocode, search_places
from app.core.service_area import locate, locate_detail
from app.core.supabase_client import get_supabase

router = APIRouter()


@router.get("")
def list_active_localities():
    """Public list of localities we deliver to (active only), for the location picker."""
    sb = get_supabase()
    rows = (
        sb.table("delivery_localities")
        .select("name, city, pincode")
        .eq("is_active", True)
        .order("city")
        .order("name")
        .execute()
        .data
    )
    return {"items": rows or []}


class PointIn(BaseModel):
    lat: float
    lng: float


def _valid_point(point: PointIn) -> None:
    if not (-90 <= point.lat <= 90 and -180 <= point.lng <= 180):
        raise HTTPException(400, "Invalid coordinates")


@router.post("/check")
def check_delivery_point(point: PointIn):
    _valid_point(point)
    return locate(get_supabase(), point.lat, point.lng)


@router.post("/locate")
def locate_delivery_point(point: PointIn):
    """Location picker: inside or not, the three nearest localities, and how far outside."""
    _valid_point(point)
    return locate_detail(get_supabase(), point.lat, point.lng)


@router.get("/geo/search")
def geo_search(q: str):
    """Address search for the location picker (OpenStreetMap, key kept on the server)."""
    q = (q or "").strip()
    if len(q) < 3:
        return {"items": []}
    try:
        return {"items": search_places(q)}
    except MapLookupError as e:
        raise HTTPException(502, str(e))


@router.get("/geo/reverse")
def geo_reverse(lat: float, lng: float):
    """Turn a map point into a readable address and PIN code."""
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise HTTPException(400, "Invalid coordinates")
    try:
        return reverse_geocode(lat, lng)
    except MapLookupError as e:
        raise HTTPException(502, str(e))


@router.get("/geo/pincode")
def geo_pincode(pin: str):
    """Fill district, state and city from a 6-digit PIN (OpenStreetMap)."""
    if not re.fullmatch(r"\d{6}", pin or ""):
        return {}
    try:
        return lookup_pincode(pin)
    except MapLookupError:
        return {}
