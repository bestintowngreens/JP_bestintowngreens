"""Address search, reverse lookup and PIN lookup through OpenStreetMap's
Nominatim service. Free and key-less.

Usage policy: at most one request per second, light use only, and an
identifying User-Agent. Set GEO_CONTACT_EMAIL (optional) to include a contact.
"""
import os
import re
import threading
import time

import requests

BASE_URL = "https://nominatim.openstreetmap.org"
TIMEOUT = 8
_lock = threading.Lock()
_last_call = [0.0]


class MapLookupError(Exception):
    pass


def _user_agent() -> str:
    contact = os.environ.get("GEO_CONTACT_EMAIL", "").strip()
    return f"JPBestInTown/1.0 ({contact})" if contact else "JPBestInTown/1.0"


def _get(path: str, params: dict):
    # Keep to one request per second, as Nominatim asks.
    with _lock:
        wait = 1.0 - (time.time() - _last_call[0])
        if wait > 0:
            time.sleep(wait)
        _last_call[0] = time.time()
    try:
        resp = requests.get(
            f"{BASE_URL}{path}",
            params=params,
            headers={"User-Agent": _user_agent(), "Accept-Language": "en"},
            timeout=TIMEOUT,
        )
    except requests.RequestException as exc:
        raise MapLookupError("Couldn't reach the map service. Please try again.") from exc
    if resp.status_code == 429:
        raise MapLookupError("The map service is busy. Please try again in a minute.")
    if not resp.ok:
        raise MapLookupError("The map service couldn't answer that. Please try again.")
    try:
        return resp.json()
    except ValueError as exc:
        raise MapLookupError("The map service sent an unreadable reply. Please try again.") from exc


def _normalise(item: dict) -> dict:
    addr = item.get("address") or {}
    pin = (addr.get("postcode") or "").strip()
    if not re.fullmatch(r"\d{6}", pin):
        pin = ""
    city = (
        addr.get("city")
        or addr.get("town")
        or addr.get("village")
        or addr.get("suburb")
        or addr.get("county")
        or ""
    )
    return {
        "label": item.get("display_name", ""),
        "lat": float(item["lat"]),
        "lng": float(item["lon"]),
        "pincode": pin,
        "city": city,
        "state": addr.get("state", ""),
        "district": addr.get("state_district") or addr.get("county") or "",
    }


def search_places(query: str) -> list:
    data = _get(
        "/search",
        {"q": query, "format": "jsonv2", "addressdetails": 1, "limit": 6, "countrycodes": "in"},
    )
    return [_normalise(r) for r in (data or []) if r.get("lat") and r.get("lon")]


def reverse_geocode(lat: float, lng: float) -> dict:
    data = _get("/reverse", {"lat": lat, "lon": lng, "format": "jsonv2", "addressdetails": 1, "zoom": 18})
    if not data or "error" in data:
        raise MapLookupError("No address found for this spot. Please click closer to the address.")
    return _normalise(data) | {"lat": lat, "lng": lng}


def lookup_pincode(pin: str) -> dict:
    """PIN code to district, state and city, using only hits whose postcode matches."""
    hits = search_places(f"{pin}, India")
    match = next((h for h in hits if h["pincode"] == pin), None)
    if not match:
        return {}
    return {"city": match["city"], "district": match["district"], "state": match["state"]}
