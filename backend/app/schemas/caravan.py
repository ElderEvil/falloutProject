"""API contracts for the visiting caravan (a trader parked in the vault's road)."""

from datetime import datetime
from typing import Literal

from sqlmodel import SQLModel


class CaravanMerchantRead(SQLModel):
    """The trader in town, named the way the settlement roster names them."""

    id: str
    name: str
    title: str
    specialty: str


class CaravanVisitStockLineRead(SQLModel):
    """One SKU on the cart, how many came, how many are left and what one costs here."""

    item_name: str
    rarity: str
    item_type: str
    quantity: int
    remaining: int
    unit_price: int
    #: The cart shows the thing itself; every gear row has art, and a chem row falls back to its glyph.
    image_url: str | None = None


class CaravanVisitStateRead(SQLModel):
    """The caravan page: who is in town (or next), the shelf, and the vault's caps.

    ``status`` is ``in_town`` only between the window's arrival and departure; ``next_arrival_at``
    is always answerable because the schedule is derived, never stored.
    """

    status: Literal["in_town", "away"]
    merchant: CaravanMerchantRead | None = None
    departure_at: datetime | None = None
    next_arrival_at: datetime
    stock: list[CaravanVisitStockLineRead] = []
    bottle_caps: int


class CaravanVisitBuyRequest(SQLModel):
    """What to take off the cart."""

    item_name: str
    quantity: int


class CaravanVisitBuyRead(SQLModel):
    """The receipt: what left the cart, what it cost and what is left of that SKU."""

    item_name: str
    quantity: int
    caps_spent: int
    bottle_caps: int
    remaining: int
