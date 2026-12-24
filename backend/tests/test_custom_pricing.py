from decimal import Decimal

import pytest

from app.core.custom_pricing import (
    basket_total,
    custom_grams_price,
    fixed_unit_price,
    meets_minimum,
    tier_portion,
)


def test_onion_tier_portion_rounds_grams_up():
    # 250 g = ₹35. ₹30 needs 214.29 g, so the customer gets 215 g for ₹30.
    p = tier_portion(35, 250, 30)
    assert p.grams == 215
    assert p.price == 30
    assert p.listed_value == Decimal("30.10")
    assert p.difference == Decimal("0.10")


def test_tomato_tier_portion():
    # 500 g = ₹45. ₹30 needs 333.33 g, so 334 g for ₹30.
    p = tier_portion(45, 500, 30)
    assert p.grams == 334
    assert p.price == 30
    assert p.listed_value == Decimal("30.06")


def test_carrot_exact_portion_has_no_extra():
    # 250 g = ₹15. ₹30 is exactly 500 g.
    p = tier_portion(15, 250, 30)
    assert p.grams == 500
    assert p.listed_value == Decimal("30.00")
    assert p.difference == Decimal("0.00")


def test_tier_at_forty():
    # 250 g = ₹35. ₹40 needs 285.71 g, so 286 g for ₹40.
    p = tier_portion(35, 250, 40)
    assert p.grams == 286
    assert p.price == 40


def test_custom_grams_round_price_down():
    # 215 g of onion at ₹35/250 g is ₹30.10, so the customer pays ₹30.
    assert custom_grams_price(35, 250, 215) == 30
    # 214 g is ₹29.96, which rounds down to ₹29.
    assert custom_grams_price(35, 250, 214) == 29


def test_custom_grams_accepts_one_gram():
    assert custom_grams_price(35, 250, 1) == 0
    assert custom_grams_price(100, 1000, 1) == 0


def test_custom_grams_rejects_fractions_and_zero():
    with pytest.raises(ValueError):
        custom_grams_price(35, 250, 0)
    with pytest.raises(ValueError):
        custom_grams_price(35, 250, 2.5)


def test_fixed_units_are_whole_and_listed_price():
    assert fixed_unit_price(10, 3) == Decimal("30.00")   # 3 bunches of coriander at ₹10
    assert fixed_unit_price(30, 1) == Decimal("30.00")   # 1 drumstick
    with pytest.raises(ValueError):
        fixed_unit_price(10, 1.5)


def test_basket_total_and_minimum():
    total = basket_total([30, 30, 30, Decimal("10.00")])
    assert total == Decimal("100.00")
    assert meets_minimum(Decimal("300.00")) is True
    assert meets_minimum(Decimal("299.99")) is False
    assert meets_minimum(300) is True


def test_ten_items_at_thirty_qualifies():
    assert meets_minimum(basket_total([30] * 10)) is True


def test_bad_inputs_rejected():
    with pytest.raises(ValueError):
        tier_portion(0, 250, 30)
    with pytest.raises(ValueError):
        tier_portion(35, 0, 30)
