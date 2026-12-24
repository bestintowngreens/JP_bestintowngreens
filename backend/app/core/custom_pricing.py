"""Pricing rules for the custom combo builder.

Weight items (listed by pack, e.g. 250 g = ₹35):
  * tier portion: the grams that give the tier price, rounded UP to a whole gram.
    The customer pays exactly the tier price (whole rupees) and gets slightly more.
  * custom grams: the customer types an amount. The price is that amount at the listed rate,
    rounded DOWN to a whole rupee.

Fixed-unit items (bunch, piece): whole units only, charged at the listed price. No tier adjustment.

Basket: the total is the sum of the line prices. An order needs a total of ₹300.00 or more.
All money uses Decimal, never float.
"""
from dataclasses import dataclass
from decimal import ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP, Decimal
from typing import Iterable

MINIMUM_BASKET = Decimal("300.00")
PAISE = Decimal("0.01")


def _dec(value) -> Decimal:
    return Decimal(str(value))


def _check_pack(listed_price, pack_grams) -> tuple[Decimal, Decimal]:
    listed = _dec(listed_price)
    pack = _dec(pack_grams)
    if listed <= 0 or pack <= 0:
        raise ValueError("Listed price and pack size must be above zero.")
    return listed, pack


@dataclass(frozen=True)
class TierPortion:
    grams: int            # whole grams the customer gets
    price: int            # whole rupees the customer pays (the tier price)
    listed_value: Decimal  # what those grams are worth at the listed rate, to paise
    difference: Decimal    # listed_value minus price: the small extra the customer gets


def tier_portion(listed_price, pack_grams, tier_price) -> TierPortion:
    """Grams for a tier price, e.g. onion 250 g = ₹35 at a ₹30 tier -> 215 g for ₹30."""
    listed, pack = _check_pack(listed_price, pack_grams)
    tier = Decimal(int(tier_price))
    if tier <= 0:
        raise ValueError("Tier price must be above zero.")
    exact = tier * pack / listed
    grams = int(exact.to_integral_value(rounding=ROUND_CEILING))
    listed_value = (Decimal(grams) * listed / pack).quantize(PAISE, rounding=ROUND_HALF_UP)
    return TierPortion(
        grams=grams,
        price=int(tier),
        listed_value=listed_value,
        difference=listed_value - tier,
    )


def custom_grams_price(listed_price, pack_grams, grams: int) -> int:
    """Price for a customer-typed amount, rounded DOWN to a whole rupee."""
    if int(grams) != grams or grams < 1:
        raise ValueError("Grams must be a whole number of at least 1.")
    listed, pack = _check_pack(listed_price, pack_grams)
    return int((Decimal(grams) * listed / pack).to_integral_value(rounding=ROUND_FLOOR))


def fixed_unit_price(listed_price, units: int) -> Decimal:
    """Bunch or piece: whole units at the listed price. No splitting, no tier."""
    if int(units) != units or units < 1:
        raise ValueError("Units must be a whole number of at least 1.")
    return (_dec(listed_price) * units).quantize(PAISE, rounding=ROUND_HALF_UP)


def basket_total(line_prices: Iterable) -> Decimal:
    return sum((_dec(p) for p in line_prices), Decimal("0.00")).quantize(PAISE)


def meets_minimum(total) -> bool:
    """₹300.00 qualifies. Anything below does not."""
    return _dec(total) >= MINIMUM_BASKET
