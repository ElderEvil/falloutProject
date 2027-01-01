"""Arena combat in one authored site scene. The expedition service owns all writes/commits."""

from typing import Literal
from uuid import UUID

from app.models.dweller import Dweller
from app.schemas.expedition import SiteCombatView, SiteDefinition, SiteRoom
from app.services.catalog_service import list_site_enemies
from app.services.combat.arena_participants import (
    ArenaParticipant,
    catalog_participants,
    charge_per_second,
    dweller_participants,
    fighter_view,
    participant_from_dweller,
)
from app.services.combat.attack_service import resolve_attacks
from app.services.combat.weapon_skill import MAX_CHARGE
from app.utils.exceptions import ValidationException

TURN_SECONDS = 2
SITE_DAMAGE_CAP_PER_TURN = 0.25
SITE_DAMAGE_CAP_PER_SECOND = SITE_DAMAGE_CAP_PER_TURN / TURN_SECONDS


def damage_per_turn(power: float) -> float:
    """Uncapped damage one basic attack deals at this combat power."""
    return power / 5 * TURN_SECONDS


def initial_combat(site: SiteDefinition, party: list[Dweller] | None = None) -> dict:
    if site.encounter is None:
        raise ValidationException(f"Missing encounter in {site.id}")
    return room_combat(site.encounter, party, site.enemy_health_scale, site.enemy_power_scale)


def room_combat(room: SiteRoom, party: list[Dweller] | None, health_scale: float, power_scale: float) -> dict:
    catalog = {entry["key"]: entry for entry in list_site_enemies()}
    opponents = []
    for spec in room.node.enemies:
        entry = catalog.get(spec.arena_key)
        if entry is None:
            raise ValidationException(f"Unknown scene enemy {spec.arena_key!r} in {room.id}")
        hp = max(1, round(entry["max_hp"] * health_scale))
        opponents.append(
            {
                **entry,
                "power": entry["power"] * power_scale,
                "max_hp": hp,
                "hp": hp,
            }
        )
    if not opponents:
        raise ValidationException(f"Combat encounter {room.id} needs an enemy")
    return {
        "round": 0,
        "next_attack_team": "A",
        "opponents": opponents,
        **({"charges": {str(d.id): 0 for d in party}} if party else {"charge": 0}),
        "carry": {},
        "events": [{"id": "0", "message": "Encounter ready", "action": None}],
    }


def _opponents(state: dict) -> list[ArenaParticipant]:
    opponents = catalog_participants(state["opponents"])
    for enemy, entry in zip(opponents, state["opponents"], strict=True):
        enemy.body = (
            "feral" if entry["key"] == "feral-ghoul" else "mutant" if entry["key"] == "super-mutant" else "human"
        )
        enemy.effect = "shot" if entry["key"] in {"raider", "super-mutant"} else "strike"
    return opponents


def _fighters(state: dict, members: list[Dweller]) -> tuple[list[ArenaParticipant], dict[str, float]]:
    by_id = {str(member.id): member for member in members}
    if not 1 <= len(members) <= 3 or len(by_id) != len(members):
        raise ValidationException("A combat party needs one to three distinct dwellers")
    charges = state.get("charges")
    if charges is None:
        # Existing solo encounters store one scalar charge.
        charges = {str(members[0].id): state["charge"]}
    if charges.keys() != by_id.keys():
        raise ValidationException("The encounter party has changed")
    fighters = dweller_participants([member.id for member in members], by_id)
    for fighter in fighters:
        if fighter.key in state.get("downed", ()):
            fighter.health = 0
    return fighters, dict(charges)


def combat_view(state: dict, party: Dweller | list[Dweller]) -> SiteCombatView:
    players, charges = _fighters(state, party if isinstance(party, list) else [party])
    return SiteCombatView(
        round=state["round"],
        next_attack_team=state["next_attack_team"],
        fighters=[fighter_view(player, int(charges[player.key])) for player in players]
        + [fighter_view(enemy) for enemy in _opponents(state)],
        events=state["events"],
    )


def encounter_threat(site: SiteDefinition, dweller: Dweller) -> Literal["low", "moderate", "high"]:
    """Estimate health pressure from actual equipment/current HP, using the site damage cap."""
    player = participant_from_dweller(dweller)
    enemies = _opponents(initial_combat(site))
    player_damage = damage_per_turn(player.power)
    incoming_cap = player.max_health * SITE_DAMAGE_CAP_PER_SECOND * TURN_SECONDS
    expected = 0.0
    for index, enemy in enumerate(enemies):
        enemy_cap = enemy.max_health * SITE_DAMAGE_CAP_PER_SECOND * TURN_SECONDS
        turns = enemy.health / max(0.1, min(player_damage, enemy_cap))
        expected += turns * sum(min(damage_per_turn(other.power), incoming_cap) for other in enemies[index:])
    ratio = expected / max(1, player.health)
    return "low" if ratio < 0.5 else "moderate" if ratio < 0.9 else "high"


def resolve_turn(
    state: dict, party: Dweller | list[Dweller], *, use_skill: bool, fighter_id: UUID | None = None
) -> tuple[dict, bool, bool, int]:
    """Resolve one team turn. Only the server's roster and saved charge can authorize a skill."""
    members = party if isinstance(party, list) else [party]
    players, charges = _fighters(state, members)
    player_turn = state["next_attack_team"] == "A"
    queued: set[str] = set()
    key = None
    if use_skill:
        if fighter_id is None and len(players) > 1:
            raise ValidationException("Choose a fighter to use a skill")
        key = str(fighter_id) if fighter_id is not None else players[0].key
        if (
            not player_turn
            or charges.get(key, 0) < MAX_CHARGE
            or not any(player.key == key and player.health > 0 for player in players)
        ):
            raise ValidationException("The active skill is not ready on this turn")
        queued.add(key)
    elif fighter_id is not None:
        raise ValidationException("A fighter can only be selected for a skill")
    enemies = _opponents(state)
    before = sum(member.health for member in members)
    carry = dict(state["carry"])
    attackers, defenders = (players, enemies) if player_turn else (enemies, players)
    attacks = resolve_attacks(
        attackers,
        defenders,
        TURN_SECONDS,
        queued,
        carry,
        cap_fraction_per_second=SITE_DAMAGE_CAP_PER_SECOND,
        scale_cap_with_skill=False,
    )
    turn = state["round"] + 1
    events = [
        *state["events"],
        *[
            {
                "id": f"{turn}:{index}",
                "message": " · ".join(attack.messages),
                "action": attack.action.model_dump(),
            }
            for index, attack in enumerate(attacks)
        ],
    ]
    won = all(enemy.health <= 0 for enemy in enemies)
    downed = []
    for player, member in zip(players, members, strict=True):
        # Keep knockout separate from persistent HP so reconnect cannot revive a fighter.
        member.health = max(1, player.health)
        if player.health <= 0:
            downed.append(player.key)
            continue
        if player.key == key and not queued:
            charges[player.key] = 0
        charges[player.key] = min(MAX_CHARGE, charges[player.key] + TURN_SECONDS * charge_per_second(player))
    lost = len(downed) == len(players)
    state = {
        "round": turn,
        "next_attack_team": "B" if state["next_attack_team"] == "A" else "A",
        "opponents": [{**entry, "hp": enemy.health} for entry, enemy in zip(state["opponents"], enemies, strict=True)],
        **({"charges": charges, "downed": downed} if "charges" in state else {"charge": charges[players[0].key]}),
        "carry": carry,
        "events": events[-60:],
    }
    return state, won, lost, before - sum(member.health for member in members)
