"""Overseer order catalog: one standing order a day, each with a benefit and a price.

Who holds the chair decides which orders are on offer; the rules live in ``overseer_order_service``.
"""

from dataclasses import dataclass

from app.core.enums import RaceEnum

ORDER_TERM_HOURS = 24


@dataclass(frozen=True)
class OrderEffect:
    """One thing an order does, in plain words and exact numbers. ``rising`` is the direction, ``gain`` the value."""

    gain: bool
    rising: bool
    text: str
    amount: str


@dataclass(frozen=True)
class OverseerOrder:
    """One order. Multipliers are neutral at 1 and ``contentment`` shifts the happiness target."""

    key: str
    label: str
    production: float = 1.0
    food_water_use: float = 1.0
    contentment: float = 0.0
    race: RaceEnum | None = None
    needs_family: bool = False

    @property
    def for_anyone(self) -> bool:
        return self.race is None and not self.needs_family

    @property
    def effects(self) -> list[OrderEffect]:
        """What the order does, gains first; derived from the numbers so the words cannot drift from the rules."""
        effects = []
        if self.production != 1:
            up = self.production > 1
            effects.append(OrderEffect(up, up, f"Make {'more' if up else 'fewer'} supplies", _percent(self.production)))
        if self.food_water_use != 1:
            up = self.food_water_use > 1
            text = f"Use {'more' if up else 'less'} food and water"
            effects.append(OrderEffect(not up, up, text, _percent(self.food_water_use)))
        if self.contentment:
            up = self.contentment > 0
            size = abs(self.contentment)
            degree = "much " if size >= 10 else "slightly " if size <= 5 else ""
            text = f"{degree}{'higher' if up else 'lower'} happiness".capitalize()
            effects.append(OrderEffect(up, up, text, f"target {self.contentment:+.0f}"))
        return sorted(effects, key=lambda effect: not effect.gain)


def _percent(multiplier: float) -> str:
    return f"{multiplier - 1:+.0%}"


OVERSEER_ORDERS: dict[str, OverseerOrder] = {
    order.key: order
    for order in (
        OverseerOrder(
            key="double_shifts",
            label="Double shifts",
            production=1.10,
            contentment=-8,
        ),
        OverseerOrder(
            key="rest_day",
            label="Rest day",
            production=0.90,
            contentment=8,
        ),
        OverseerOrder(
            key="family_hours",
            label="Family hours",
            food_water_use=1.10,
            contentment=5,
            needs_family=True,
        ),
        OverseerOrder(
            key="old_world_rationing",
            label="Old World rationing",
            food_water_use=0.85,
            contentment=-5,
            race=RaceEnum.GHOUL,
        ),
        OverseerOrder(
            key="heavy_labour",
            label="Heavy labour",
            production=1.15,
            food_water_use=1.15,
            race=RaceEnum.SUPER_MUTANT,
        ),
        OverseerOrder(
            key="optimised_rota",
            label="Optimised rota",
            production=1.15,
            contentment=-10,
            race=RaceEnum.SYNTH,
        ),
    )
}
