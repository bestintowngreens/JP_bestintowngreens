"""Delivery service area: each locality's OpenStreetMap outline (or a point
where no outline exists) extended outward by BUFFER_M metres, merged into one
shape. A location is deliverable only if it falls inside that shape.

Free data only: OpenStreetMap Nominatim, which asks for at most one request per
second and an identifying User-Agent. Geometry is done in a local flat
projection, which is accurate to well under 1% at this scale (a few km).
"""
import math
import threading
import time

import requests
from shapely.geometry import Point, mapping, shape
from shapely.ops import transform, unary_union

BUFFER_M = 3000.0
CACHE_SECONDS = 300
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
USER_AGENT = "JPsBestInTown-delivery-areas/1.0"

_throttle_lock = threading.Lock()
_last_call = [0.0]
_cache = {"at": 0.0, "areas": []}


def _throttle():
    with _throttle_lock:
        wait = 1.1 - (time.monotonic() - _last_call[0])
        if wait > 0:
            time.sleep(wait)
        _last_call[0] = time.monotonic()


def geocode_locality(name: str, city: str):
    """Look up one locality. Returns {lat, lng, geometry} or None when nothing
    usable is found inside Tamil Nadu. geometry is a shapely polygon when
    OpenStreetMap has an outline, otherwise None (point only)."""
    _throttle()
    try:
        resp = requests.get(
            NOMINATIM_URL,
            params={
                "q": f"{name}, {city}, Tamil Nadu, India",
                "format": "jsonv2",
                "polygon_geojson": 1,
                "limit": 1,
                "countrycodes": "in",
            },
            headers={"User-Agent": USER_AGENT},
            timeout=10,
        )
        resp.raise_for_status()
        hits = resp.json()
    except Exception:
        return None
    if not hits:
        return None
    hit = hits[0]
    if "tamil nadu" not in (hit.get("display_name") or "").lower():
        return None
    geometry = None
    gj = hit.get("geojson")
    if gj and gj.get("type") in ("Polygon", "MultiPolygon"):
        try:
            geometry = shape(gj)
        except Exception:
            geometry = None
    return {"lat": float(hit["lat"]), "lng": float(hit["lon"]), "geometry": geometry}


def _projection(lat0: float, lng0: float):
    kx = 111320.0 * math.cos(math.radians(lat0))
    ky = 110574.0

    def forward(x, y):  # lng, lat -> metres
        return ((x - lng0) * kx, (y - lat0) * ky)

    def inverse(x, y):  # metres -> lng, lat
        return (lng0 + x / kx, lat0 + y / ky)

    return forward, inverse


def _shape_for(loc: dict):
    if loc.get("outline"):
        return shape(loc["outline"])
    return Point(loc["lng"], loc["lat"])


def build_service_area(localities: list):
    """localities: [{name, lat, lng, outline}] -> GeoJSON geometry dict, or None."""
    if not localities:
        return None
    lat0 = sum(l["lat"] for l in localities) / len(localities)
    lng0 = sum(l["lng"] for l in localities) / len(localities)
    forward, inverse = _projection(lat0, lng0)
    zones = [transform(forward, _shape_for(l)).buffer(BUFFER_M, quad_segs=16) for l in localities]
    merged = unary_union(zones)
    back = transform(inverse, merged).simplify(0.00005, preserve_topology=True)
    return mapping(back)


def _load_areas(sb):
    now = time.monotonic()
    if now - _cache["at"] < CACHE_SECONDS:
        return _cache["areas"]
    rows = (
        sb.table("serviceable_pincodes")
        .select("pincode, service_area")
        .eq("is_active", True)
        .execute()
        .data
        or []
    )
    areas = [
        {"pincode": r["pincode"], "geom": shape(r["service_area"])}
        for r in rows
        if r.get("service_area")
    ]
    _cache["at"] = now
    _cache["areas"] = areas
    return areas


def locate(sb, lat: float, lng: float) -> dict:
    """Is this point inside an active delivery service area?"""
    point = Point(lng, lat)
    for area in _load_areas(sb):
        if area["geom"].covers(point):
            return {"serviceable": True, "pincode": area["pincode"]}
    return {"serviceable": False, "pincode": None}


def _split_names(area_name: str):
    return [n.strip() for n in (area_name or "").split(",") if n.strip()]


def refresh_pincode_service_area(sb, pincode: str, area_name: str, city: str) -> dict:
    """Geocode any locality not yet known for this PIN, rebuild the service
    area and save it. Localities already geocoded are reused, not looked up
    again. Returns a summary for the admin."""
    current = sb.table("serviceable_pincodes").select("localities").eq("pincode", pincode).execute().data or []
    known = {}
    for l in (current[0].get("localities") or []) if current else []:
        if l.get("lat") is not None:
            known[(l.get("name") or "").lower()] = l

    localities, not_found = [], []
    for name in _split_names(area_name):
        if name.lower() in known:
            localities.append(known[name.lower()])
            continue
        found = geocode_locality(name, city)
        if not found:
            not_found.append(name)
            continue
        outline = mapping(found["geometry"]) if found["geometry"] is not None else None
        localities.append({"name": name, "lat": found["lat"], "lng": found["lng"], "outline": outline})

    area = build_service_area(localities)
    sb.table("serviceable_pincodes").update({"localities": localities, "service_area": area}).eq("pincode", pincode).execute()
    _cache["at"] = 0.0
    return {
        "localities": len(localities),
        "with_outline": sum(1 for l in localities if l.get("outline")),
        "not_found": not_found,
    }


def _haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def locate_detail(sb, lat: float, lng: float) -> dict:
    """Full answer for the location picker.

    - serviceable: the point is inside a service area (including its 3 km margin).
    - nearest: up to three localities closest to the point, with distances.
      Used when the PIN is unclear, so the customer can choose their area.
    - distance_to_area_m: when outside, how far the point is beyond the edge
      of the service area (0 when inside).
    """
    result = locate(sb, lat, lng)
    rows = (
        sb.table("serviceable_pincodes")
        .select("pincode, city, localities")
        .eq("is_active", True)
        .execute()
        .data
        or []
    )
    options = []
    for r in rows:
        for l in r.get("localities") or []:
            if l.get("lat") is None or l.get("lng") is None:
                continue
            options.append({
                "label": l.get("name") or "",
                "pincode": r["pincode"],
                "city": r.get("city") or "",
                "lat": l["lat"],
                "lng": l["lng"],
                "distance_m": round(_haversine_m(lat, lng, l["lat"], l["lng"])),
            })
    options.sort(key=lambda o: o["distance_m"])

    edge_m = 0
    if not result["serviceable"]:
        areas = _load_areas(sb)
        if areas:
            forward, _ = _projection(lat, lng)
            point = transform(forward, Point(lng, lat))
            edge_m = round(min(transform(forward, a["geom"]).distance(point) for a in areas))
    return {**result, "nearest": options[:3], "distance_to_area_m": edge_m}
