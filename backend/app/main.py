import logging

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware

from app.core.config import settings
from app.core.rate_limit import limiter
from app.core.product_schema import ProductInputError
from app.routers import products, categories, home, cart, coupons, orders, admin, wishlist, auth, reviews, returns
from app.routers import delivery_areas
from app.routers import support
from app.routers import promotions
from app.routers import combos
from app.routers import polls as poll_routes
from app.routers import admin_customer_tools as customer_tools_routes
from app.routers import custom_pricing as custom_pricing_routes
from app.routers import custom_pack as custom_pack_routes
from app.routers import push as push_routes
from app.routers.seller import router as seller_router
from app.routers.admin_sellers import router as admin_sellers_router

logger = logging.getLogger("jp_best_in_town.api")

# Only initializes if SENTRY_DSN is actually set — a missing DSN in local
# dev should never crash the app or send noise to a shared Sentry
# project, it should just silently mean "no error monitoring locally."
if settings.SENTRY_DSN:
    import sentry_sdk
    sentry_sdk.init(
        dsn=settings.SENTRY_DSN,
        traces_sample_rate=0.1,  # 10% of requests get performance tracing — full request bodies/errors are always captured regardless
        send_default_pii=False,  # don't auto-attach request bodies/user data to error reports; the application handles PII carefully elsewhere, no reason to also pipe it into a third-party error tracker by default
    )

app = FastAPI(title="DailyGrabs API", version="0.1.0")

# Required for the @limiter.limit(...) decorators in routers/auth.py and
# routers/coupons.py to work at all — without app.state.limiter set,
# slowapi's decorator raises at request time instead of enforcing a limit.
# This was previously missing; those decorators were not actually active.
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
app.add_middleware(SlowAPIMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(categories.router, prefix="/api/categories", tags=["categories"])
app.include_router(home.router, prefix="/api/home", tags=["home"])
app.include_router(products.router, prefix="/api/products", tags=["products"])
app.include_router(cart.router, prefix="/api/cart", tags=["cart"])
app.include_router(coupons.router, prefix="/api/coupons", tags=["coupons"])
app.include_router(orders.router, prefix="/api/orders", tags=["orders"])
app.include_router(delivery_areas.router, prefix="/api/delivery-areas", tags=["delivery-areas"])
app.include_router(admin.router, prefix="/api/admin", tags=["admin"])
app.include_router(wishlist.router, prefix="/api/wishlist", tags=["wishlist"])
app.include_router(seller_router, prefix="/api/seller", tags=["seller"])
app.include_router(admin_sellers_router, prefix="/api/admin/sellers", tags=["admin-sellers"])
app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(reviews.router, prefix="/api/reviews", tags=["reviews"])
app.include_router(returns.router, prefix="/api/returns", tags=["returns"])
app.include_router(support.router, prefix="/api/support", tags=["support"])
app.include_router(support.admin_router, prefix="/api/admin/support", tags=["admin-support"])
app.include_router(promotions.router, prefix="/api/promotions", tags=["promotions"])
app.include_router(promotions.admin_router, prefix="/api/admin/promotions", tags=["admin-promotions"])
app.include_router(combos.router, prefix="/api/combos", tags=["combos"])
app.include_router(combos.admin_router, prefix="/api/admin/combos", tags=["admin-combos"])
app.include_router(customer_tools_routes.router, prefix="/api/admin/customer-tools", tags=["admin-customer-tools"])
app.include_router(custom_pricing_routes.router, prefix="/api/admin/custom-pricing", tags=["admin-custom-pricing"])
app.include_router(custom_pack_routes.router, prefix="/api/custom-pack", tags=["custom-pack"])
app.include_router(push_routes.router, prefix="/api/push", tags=["push"])
app.include_router(poll_routes.router, prefix="/api/polls", tags=["polls"])
app.include_router(push_routes.admin_router, prefix="/api/admin/push", tags=["admin-push"])


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "jps-best-in-town-api"}


# BUGFIX: Starlette's CORSMiddleware only adds CORS headers on the
# success path — an unhandled exception (any bug we haven't explicitly
# turned into an HTTPException) skips it entirely, past ServerErrorMiddleware,
# with no Access-Control-Allow-Origin header on the resulting 500. The
# browser then reports a CORS failure instead of the real 500, which is
# exactly the misleading symptom that sent us hunting in the wrong place
# for the new-arrivals bug. This catch-all re-runs CORSMiddleware's own
# origin check by hand so every 500 — known or not-yet-found — still
# reaches the frontend as a readable 500 instead of a fake CORS error.
@app.exception_handler(ProductInputError)
async def product_input_error_handler(request: Request, exc: ProductInputError):
    """Same {"detail": "<message>"} shape every frontend already reads, plus the
    structured per-field errors for clients that want them."""
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail, "errors": [e.as_dict() for e in exc.errors]},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)

    response = JSONResponse(status_code=500, content={"detail": "Internal server error"})

    origin = request.headers.get("origin")
    if origin and (origin in settings.CORS_ORIGINS or "*" in settings.CORS_ORIGINS):
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Credentials"] = "true"
        response.headers["Vary"] = "Origin"

    return response