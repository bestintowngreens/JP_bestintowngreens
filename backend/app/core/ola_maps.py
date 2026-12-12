"""Ola Maps lookups (forward search and reverse geocoding), called from the
backend so the API key never reaches the browser.

Set OLA_MAPS_API_KEY in the backend environment. Field names follow Ola's
published reference (results[].geometry.location, address_components with
types), so check one live response after deploy.
"""
import os

import requests

BASE_URL = "https://api.olamaps.io"
TIMEOUT = 8


class OlaMapsError(Exception):
    pass


def _api_key() -> str:
    key = os.environ.get("OLA_MAPS_API_KEY", "").strip()
    if not key:
        raise OlaMapsError("Maps lookup isn't set up yet.")
    return key


def _get(path: str, params: dict) -> dict:
    try:
        resp = requests.get(f"{BASE_URL}{path}", params={**params, "api_key": _api_key()}, timeout=TIMEOUT)
    except requests.RequestException as exc:
        raise OlaMapsError("Couldn't reach the maps service. Please try again.") from exc
    if resp.status_code == 429:
        raise OlaMapsError("The maps service is busy. Please try again in a minute.")
    if not resp.ok:
        raise OlaMapsError("The maps service couldn't answer that. Please try again.")
    return resp.json()


def _component(components: list, kind: str) -> str:
    for c in components or []:
        if kind in (c.get("types") or []):
            return c.get("long_name") or ""
    return ""


def _normalise(result: dict) -> dict:
    loc = (result.get("geometry") or {}).get("location") or {}
    comps = result.get("address_components") or []
    return {
        "label": result.get("formatted_address") or result.get("name") or "",
        "lat": loc.get("lat"),
        "lng": loc.get("lng"),
        "pincode": _component(comps, "postal_code"),
        "city": _component(comps, "locality") or _component(comps, "administrative_area_level_2"),
        "state": _component(comps, "administrative_area_level_1"),
        "district": _component(comps, "administrative_area_level_2"),
    }


def search_places(query: str) -> list:
    data = _get("/places/v1/geocode", {"address": query})
    return [_normalise(r) for r in (data.get("results") or [])[:6] if (r.get("geometry") or {}).get("location")]


def reverse_geocode(lat: float, lng: float) -> dict:
    data = _get("/places/v1/reverse-geocode", {"latlng": f"{lat},{lng}"})
    results = data.get("results") or []
    if not results:
        raise OlaMapsError("No address found for this spot. Please drop the pin closer to the address.")
    return _normalise(results[0]) | {"lat": lat, "lng": lng}


def lookup_pincode(pin: str) -> dict:
    """PIN code to district, state and city, using only Ola hits whose postal code matches."""
    hits = search_places(f"{pin}, India")
    match = next((h for h in hits if h["pincode"] == pin), None)
    if not match:
        return {}
    return {"city": match["city"], "district": match["district"], "state": match["state"]}
