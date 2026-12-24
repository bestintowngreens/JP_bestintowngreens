"""Admin preview of the custom builder's pricing, so the calculation is visible before a combo is saved."""
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.core.custom_pricing import custom_grams_price, tier_portion
from app.core.roles import require_admin

router = APIRouter(dependencies=[Depends(require_admin)])


class WeightPreviewIn(BaseModel):
    listed_price: float = Field(gt=0, le=100000)
    pack_grams: int = Field(gt=0, le=100000)
    tier_price: int = Field(gt=0, le=10000)
    customer_grams: Optional[int] = Field(default=None, ge=1, le=100000)


@router.post("/weight-preview")
def weight_preview(body: WeightPreviewIn):
    tier = tier_portion(body.listed_price, body.pack_grams, body.tier_price)
    result = {
        "tier": {
            "grams": tier.grams,
            "price": tier.price,
            "listed_value": str(tier.listed_value),
            "difference": str(tier.difference),
        }
    }
    if body.customer_grams:
        result["custom"] = {
            "grams": body.customer_grams,
            "price": custom_grams_price(body.listed_price, body.pack_grams, body.customer_grams),
        }
    return result
