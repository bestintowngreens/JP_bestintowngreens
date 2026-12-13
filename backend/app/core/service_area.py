"""Delivery coverage, defined by localities.

Each active locality is a point from the map lookup. Its coverage is a circle of
BUFFER_M metres around that point. The service area is the union of all active
circles. A PIN code plays no part in deciding delivery.
"""
import math
import threading
import time

from shapely.geometry import Point
from shapely.ops import transform, unary_union

BUFFER_M = 5000.0
CACHE_SECONDS = 300
_lock = threading.Lock()
_cache = {"at": None, "area": None, "localities": []}


def _projection(lat0: float, lng0: float):
    kx = 111320.0 * math.cos(math.radians(lat0))
    ky = 110574.0

    def forward(x, y):  # lng, lat -> metres
        return ((x - lng0) * kx, (y - lat0) * ky)

    def inverse(x, y):  # metres -> lng, lat
        return (lng0 + x / kx, lat0 + y / ky)

    return forward, inverse


def build_area(localities: list):
    """Union of a circle per locality, as a shapely geometry (lng/lat), or None."""
    if not localities:
        return None
    lat0 = sum(l["lat"] for l in localities) / len(localities)
    lng0 = sum(l["lng"] for l in localities) / len(localities)
    forward, inverse = _projection(lat0, lng0)
    zones = [transform(forward, Point(l["lng"], l["lat"])).buffer(BUFFER_M, quad_segs=16) for l in localities]
    return transform(inverse, unary_union(zones)).simplify(0.00005, preserve_topology=True)


def invalidate_cache() -> None:
    with _lock:
        _cache["at"] = None


def _current(sb) -> dict:
    now = time.monotonic()
    # "at" is None until the first load. Comparing against 0.0 wrongly treated a
    # freshly started server (small uptime) as already loaded, so it reported
    # no service area.
    if _cache["at"] is not None and now - _cache["at"] < CACHE_SECONDS:
        return _cache
    rows = (
        sb.table("delivery_localities")
        .select("id, name, city, pincode, lat, lng")
        .eq("is_active", True)
        .execute()
        .data
        or []
    )
    with _lock:
        _cache.update(at=now, area=build_area(rows), localities=rows)
    return _cache


def locate(sb, lat: float, lng: float) -> dict:
    """Is this point inside the service area?"""
    cur = _current(sb)
    serviceable = bool(cur["area"] is not None and cur["area"].covers(Point(lng, lat)))
    return {"serviceable": serviceable}


def _haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def locate_detail(sb, lat: float, lng: float) -> dict:
    """Location picker answer: inside or not, the three nearest localities, and how
    far outside the service area the point is (0 when inside)."""
    cur = _current(sb)
    serviceable = bool(cur["area"] is not None and cur["area"].covers(Point(lng, lat)))
    nearest = sorted(
        (
            {
                "label": l["name"],
                "pincode": l.get("pincode") or "",
                "city": l["city"],
                "lat": l["lat"],
                "lng": l["lng"],
                "distance_m": round(_haversine_m(lat, lng, l["lat"], l["lng"])),
            }
            for l in cur["localities"]
        ),
        key=lambda o: o["distance_m"],
    )[:3]

    edge_m = 0
    if not serviceable and cur["area"] is not None:
        forward, _ = _projection(lat, lng)
        point = transform(forward, Point(lng, lat))
        edge_m = round(transform(forward, cur["area"]).distance(point))
    return {"serviceable": serviceable, "nearest": nearest, "distance_to_area_m": edge_m}
