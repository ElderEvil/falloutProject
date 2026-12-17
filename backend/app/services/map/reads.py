"""Map reads: location detail and full world-map assembly.

The description/clear-state/group-key helpers shape persisted rows into the wire
contract, and site markers project the expedition catalog onto the map.
"""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Literal
from uuid import UUID

from app.core.enums import LocationTypeEnum
from app.core.game_config import game_config
from app.crud.combat_zone import combat_zone_crud
from app.crud.exploration import exploration as exploration_crud
from app.crud.raid import raid as raid_crud
from app.crud.vault_slot import vault_slot as vault_slot_crud
from app.crud.world_location import world_location as wl_crud
from app.models.exploration import IN_PROGRESS_STATUSES
from app.models.world_location import VaultLocationState, WorldLocation
from app.schemas.wasteland_location import (
    CaravanStockLineRead,
    CombatZoneMarkerRead,
    DiscoveryRouteRead,
    DwellerRef,
    ExpeditionSiteMarkerRead,
    LocationClearStateRead,
    LocationLootEntryRead,
    LocationShoppingStateRead,
    PlaceGroupRead,
    PlayerVaultMarkerRead,
    VaultMapResponse,
    VaultMarkerRead,
    WastelandLocationWithDwellers,
)
from app.services.catalog_service import load_expedition_sites
from app.services.collectible_service import collectible_service
from app.services.exploration.caravan_merchants import merchant_for, stock_for
from app.services.exploration.site_offers import (
    SiteBlockState,
    journey_offer_context,
    site_block_state,
    site_is_offered,
    uses_single_scene,
)
from app.services.map import bio_registration, discovery
from app.services.map.world_generation import GENERATOR_VERSION, WorldConfig
from app.services.world_snapshot_service import world_snapshot_service
from app.utils import world_terrain
from app.utils.collectibles import collectible_for_location, salvage_ready
from app.utils.encounter import profile_for
from app.utils.place_groups import effective_place_group, load_place_groups, location_xp_for, trade_entry, trade_terms
from app.utils.place_loot import loot_table
from app.utils.places import WORLD_SCALE
from app.utils.pvp_targets import is_abandoned, raid_block_reason
from app.utils.time import utcnow
from app.utils.vault_slots import slot_coords

if TYPE_CHECKING:
    from sqlmodel.ext.asyncio.session import AsyncSession

    from app.models.vault import Vault
    from app.schemas.expedition import SiteDefinition


def _description_for(state: VaultLocationState, location: WorldLocation) -> str | None:
    """Canonical lore, then per-vault description, then the archetype's shared lore."""
    if location.description:
        return location.description
    if state.description:
        return state.description
    group = effective_place_group(location.group_key, location.kind)
    return group.get("description") if group else None


def _clear_state_for(state: VaultLocationState, location: WorldLocation) -> LocationClearStateRead | None:
    """Derive the read-only clear state for a map point, or None when not clearable.

    Availability is computed from ``now`` and never persisted; non-clearable
    groups and ungrouped points carry no clear state on the wire.
    """
    group = effective_place_group(location.group_key, location.kind)
    if group is None or not group.get("clearable"):
        return None
    now = utcnow()
    tier = min(state.clear_count, game_config.exploration.dispatch.escalation_cap)
    profile = profile_for(min(5, (group.get("base_difficulty") or 1) + tier))
    return LocationClearStateRead(
        clearable=True,
        cleared=state.is_cleared(now),
        clear_count=state.clear_count,
        tier=tier,
        time_remaining_seconds=state.time_remaining_seconds(now),
        danger=profile.danger,
        min_party=profile.min_party,
        required_power=profile.required_power,
        complete_power=profile.complete_power,
        loot_table=group.get("loot_table"),
        xp_per_survivor=location_xp_for(group, tier),
        loot_preview=_loot_preview(group.get("loot_table")),
    )


def _loot_preview(loot_key: str | None) -> list[LocationLootEntryRead]:
    """Declared rolls for the map preview; ``signature`` marks the table's identity entry."""
    table = loot_table(loot_key) if loot_key else None
    if table is None:
        return []
    return [
        LocationLootEntryRead(
            item_type=entry["type"],
            rarity=entry["rarity"],
            junk_types=entry.get("junk_types") or [],
            weapon_types=entry.get("weapon_types") or [],
            signature=index == 0,
        )
        for index, entry in enumerate(table["items"])
    ]


def _shopping_for(
    state: VaultLocationState,
    location: WorldLocation,
    *,
    unlocked: bool,
    busy: bool,
    has_slot: bool,
    now: datetime,
) -> LocationShoppingStateRead | None:
    """The shopping-trip offer for a tradeable place, with the single reason it is refused (None = ready).

    Shopfront for the service's own rule: a refusal here is the message ``dispatch`` would raise, so the
    map never dangles a button the write path rejects. The merchant and its stock come from the same
    ``(place, shopping_available_at)`` window ``settle_shopping`` reads, so the offer is the delivery.
    """
    entry = trade_entry(location.name)
    fee, cooldown_hours = trade_terms(effective_place_group(location.group_key, location.kind))
    if entry is None or fee == 0:
        return None
    merchant = merchant_for(location.name, state.shopping_available_at)
    remaining = 0
    if state.shopping_available_at is not None:
        remaining = max(0, int((state.shopping_available_at - now).total_seconds()))
    refusal = (
        "Not known to the vault"
        if not unlocked
        else "A party is already on its way"
        if busy
        else "No shopping trip ready yet"
        if remaining
        else "Vault has no map placement"
        if not has_slot
        else None
    )
    return LocationShoppingStateRead(
        material=entry["material"],
        band=entry["band"],
        caps_cost=fee,
        party_cap=game_config.exploration.dispatch.max_party_size,
        merchant_id=merchant.id,
        merchant_name=merchant.name,
        merchant_title=merchant.title,
        specialty=merchant.specialty,
        stock=[
            CaravanStockLineRead(
                item_name=line.item_name,
                rarity=line.rarity,
                quantity=line.quantity,
                unit_value=line.unit_value,
            )
            for line in stock_for(location.name, state.shopping_available_at, entry)
        ],
        cooldown_remaining_seconds=remaining,
        cooldown_total_seconds=cooldown_hours * 3600,
        refusal_reason=refusal,
    )


def _action_for(
    state: VaultLocationState,
    location: WorldLocation,
    *,
    unlocked: bool,
    busy: bool = False,
    shopping: LocationShoppingStateRead | None = None,
) -> Literal["clear", "salvage", "trade", "none"]:
    """What the map offers at this point: clear, a salvage, trade, or nothing.

    A place the vault has not unlocked, or one with a party already en route, offers nothing:
    the dispatch service refuses both, so advertising an action here would only produce a dead-end
    button. Salvage implies the place is not clearable and the catalog binds a salvage collectible to
    it; ``salvage_ready`` is the same rule the write path applies, so a searched place — magazine
    included — offers nothing ever again. The collectible feature flag keeps inert places inert
    while the content is switched off.
    """
    if shopping is not None and shopping.refusal_reason is None:
        return "trade"
    if not unlocked:
        return "none"
    if busy:
        return "none"
    group = effective_place_group(location.group_key, location.kind)
    if group is not None and group.get("clearable"):
        return "clear"
    entry = collectible_for_location(location.name, action="salvage")
    if game_config.features.collectibles and entry is not None and salvage_ready(searched_at=state.searched_at):
        return "salvage"
    return "none"


# Trade is a property of the archetype, not of a trip's availability: these two groups are the
# market destinations, so their markers keep the trade shape whether or not a party can be sent.
_TRADE_PURPOSE_GROUPS = frozenset({"settlement", "city"})


def _purpose_for(state_type: LocationTypeEnum, location: WorldLocation) -> Literal["clear", "trade", "look", "home"]:
    """Static marker purpose for a place.

    Derived only from the vault's classification of the row (home vault vs a place) and the
    place's catalog archetype — never from ``action``, unlock or dispatch state, so scouting,
    dispatching and clearing leave the silhouette unchanged.
    """
    if state_type == LocationTypeEnum.HOME_VAULT:
        return "home"
    group = effective_place_group(location.group_key, location.kind)
    if group is None:
        return "look"
    if group["key"] in _TRADE_PURPOSE_GROUPS:
        return "trade"
    if group.get("clearable"):
        return "clear"
    return "look"


def _group_key_for(location: WorldLocation) -> str | None:
    """Effective archetype key for the wire.

    An ungrouped PLACE resolves to the default ``wasteland_site`` archetype
    (when emergent sites are enabled), so the client renders a real site icon
    instead of falling back to a bare marker-type glyph.
    """
    group = effective_place_group(location.group_key, location.kind)
    return group["key"] if group else None


async def get_location_detail(
    db_session: AsyncSession,
    vault: Vault,
    location_id: UUID,
) -> WastelandLocationWithDwellers:
    """Return a single location with its linked dweller references."""
    from app.utils.exceptions import ensure_found

    pair = await wl_crud.get_state_with_location(db_session, vault.id, location_id)
    pair = ensure_found(pair, WorldLocation, identifier=location_id)
    location, state = pair

    refs_map = await wl_crud.get_dweller_refs(db_session, vault.id, [location.id])
    refs = refs_map.get(location.id, [])

    dweller_refs = [
        DwellerRef(
            dweller_id=r["dweller_id"],
            first_name=r["first_name"],
            last_name=r["last_name"],
            relation=r["relation"],
            is_unlocked=r.get("is_unlocked", False),
        )
        for r in refs
    ]
    location_unlocked = any(r.is_unlocked for r in dweller_refs)
    busy = await exploration_crud.has_active_dispatch_to(db_session, vault_id=vault.id, location_id=state.location_id)
    shopping = _shopping_for(
        state,
        location,
        unlocked=location_unlocked,
        busy=await exploration_crud.has_unfinished_dispatch_to(
            db_session, vault_id=vault.id, location_id=state.location_id
        ),
        has_slot=await vault_slot_crud.get_by_vault(db_session, vault.id) is not None,
        now=utcnow(),
    )

    return WastelandLocationWithDwellers(
        id=state.location_id,
        name=location.name,
        normalized_name=location.normalized_name,
        type=state.type,
        coord_x=round(location.coord_x * WORLD_SCALE, 1),
        coord_y=round(location.coord_y * WORLD_SCALE, 1),
        description=_description_for(state, location),
        group_key=_group_key_for(location),
        vault_id=vault.id,
        exploration_id=state.exploration_id,
        created_at=state.created_at,
        dwellers=dweller_refs,
        is_unlocked=location_unlocked,
        dispatch_in_progress=busy,
        clear_state=_clear_state_for(state, location),
        shopping=shopping,
        purpose=_purpose_for(state.type, location),
        action=_action_for(state, location, unlocked=location_unlocked, busy=busy, shopping=shopping),
    )


async def get_vault_map(db_session: AsyncSession, vault: Vault, *, unlocked_only: bool = False) -> VaultMapResponse:
    """Build the full world-map payload for a vault.

    When *unlocked_only* is True, non-VAULT locations without any unlocked
    DwellerLocation link are excluded.  HOME_VAULT is always retained.
    """
    await bio_registration.ensure_home_marker(db_session, vault)

    # --- persisted locations ---
    pairs = await wl_crud.get_states_by_vault(db_session, vault.id)
    location_ids = [state.location_id for _, state in pairs]
    dweller_refs_map = await wl_crud.get_dweller_refs(db_session, vault.id, location_ids)
    dispatch_targets = await exploration_crud.get_active_dispatch_location_ids(db_session, vault_id=vault.id)
    unfinished_targets = await exploration_crud.get_active_dispatch_location_ids(
        db_session, vault_id=vault.id, statuses=IN_PROGRESS_STATUSES
    )
    has_slot = await vault_slot_crud.get_by_vault(db_session, vault.id) is not None
    first_finders = await wl_crud.first_finders(db_session, location_ids)
    now = utcnow()

    locations: list[WastelandLocationWithDwellers] = []
    for location, state in pairs:
        refs = dweller_refs_map.get(state.location_id, [])
        dweller_refs = [
            DwellerRef(
                dweller_id=r["dweller_id"],
                first_name=r["first_name"],
                last_name=r["last_name"],
                relation=r["relation"],
                is_unlocked=r.get("is_unlocked", False),
            )
            for r in refs
        ]
        location_unlocked = any(r.is_unlocked for r in dweller_refs)
        busy = state.location_id in dispatch_targets

        # When filtering, keep HOME_VAULT and unlocked locations; drop locked ones
        if unlocked_only and state.type != LocationTypeEnum.HOME_VAULT and not location_unlocked:
            continue

        shopping = _shopping_for(
            state,
            location,
            unlocked=location_unlocked,
            busy=state.location_id in unfinished_targets,
            has_slot=has_slot,
            now=now,
        )
        finder_id, finder_number = first_finders.get(state.location_id, (None, None))
        locations.append(
            WastelandLocationWithDwellers(
                id=state.location_id,
                found_first=finder_id == vault.id,
                first_found_by=finder_number if finder_id not in (None, vault.id) else None,
                name=location.name,
                normalized_name=location.normalized_name,
                type=state.type,
                coord_x=round(location.coord_x * WORLD_SCALE, 1),
                coord_y=round(location.coord_y * WORLD_SCALE, 1),
                description=_description_for(state, location),
                group_key=_group_key_for(location),
                vault_id=vault.id,
                exploration_id=state.exploration_id,
                created_at=state.created_at,
                dwellers=dweller_refs,
                is_unlocked=location_unlocked,
                dispatch_in_progress=busy,
                clear_state=_clear_state_for(state, location),
                shopping=shopping,
                purpose=_purpose_for(state.type, location),
                action=_action_for(state, location, unlocked=location_unlocked, busy=busy, shopping=shopping),
            )
        )

    # --- seeded NPC vault signals (persisted registry rows) ---
    seeded_vaults = await wl_crud.get_seeded_vaults(db_session)
    vault_markers = [
        VaultMarkerRead(
            name=row.name,
            coord_x=round(row.coord_x * WORLD_SCALE, 1),
            coord_y=round(row.coord_y * WORLD_SCALE, 1),
            type="vault",
            description=row.description or "An unclassified vault signal. No contact established.",
        )
        for row in seeded_vaults
    ]

    discovery_routes = await discovery.get_discovery_routes(db_session, vault.id)
    explored = await _explored(db_session, locations, discovery_routes)

    # --- real player vaults on the shared atlas (discoverable by all users) ---
    # The raid flag comes from the same predicate the launch path applies, so the atlas never
    # offers a raid the service would refuse.
    now = utcnow()
    slot_rows = await vault_slot_crud.list_markers(db_session)
    # Viewer-side rails are per-vault, not per-marker: read them once.
    viewer_has_active_raid = await raid_crud.has_active_for_attacker(db_session, vault.id)
    viewer_last_raid_at = await raid_crud.last_launched_at(db_session, vault.id)
    active_defenders = await raid_crud.active_defenders(db_session)
    player_vaults = []
    for row in slot_rows:
        reason = raid_block_reason(
            now=now,
            viewer_vault_id=vault.id,
            viewer_owner_id=vault.user_id,
            viewer_mode=vault.vault_mode,
            target_vault_id=row["vault_id"],
            target_mode=row["vault_mode"],
            target_owner_id=row["user_id"],
            target_scenario_key=row["scenario_key"],
            target_incidents_disabled=row["incidents_disabled"],
            target_created_at=row["created_at"],
            target_dweller_count=row["dweller_count"] or 0,
            target_has_incoming_raid=row["vault_id"] in active_defenders,
            target_shielded_until=row["shielded_until"],
            new_vault_hours=game_config.diplomacy.raid_new_vault_hours,
            min_dwellers=game_config.diplomacy.raid_min_dwellers,
            viewer_has_active_raid=viewer_has_active_raid,
            viewer_last_raid_at=viewer_last_raid_at,
            raid_cooldown_hours=game_config.diplomacy.raid_cooldown_hours,
        )
        presence = row["last_presence_at"]
        activity = row["last_activity_time"]
        last_seen = activity if presence is None or activity is None else max(activity, presence)
        player_vaults.append(
            PlayerVaultMarkerRead(
                vault_id=row["vault_id"],
                number=row["number"],
                coord_x=round(slot_coords(row["slot_index"])[0] * WORLD_SCALE, 1),
                coord_y=round(slot_coords(row["slot_index"])[1] * WORLD_SCALE, 1),
                owner_username=row["username"] or "Unknown",
                is_mine=row["user_id"] == vault.user_id,
                raidable=reason is None,
                raid_blocked_reason=reason,
                vault_mode=row["vault_mode"],
                abandoned=is_abandoned(last_seen, now=now, frozen_after_days=game_config.game_loop.frozen_after_days),
            )
        )

    expedition_sites = await _expedition_site_markers(db_session, vault)
    combat_zone_poi = await combat_zone_crud.get_poi(db_session)
    # A landmark exists only once this vault has found it: no discovery, no map pin and no entry.
    combat_zone = None
    if combat_zone_poi is not None and await wl_crud.is_location_unlocked(
        db_session, vault_id=vault.id, location_id=combat_zone_poi.id
    ):
        combat_zone = CombatZoneMarkerRead(
            id=str(combat_zone_poi.id),
            name=combat_zone_poi.name,
            coord_x=round(combat_zone_poi.coord_x * WORLD_SCALE, 1),
            coord_y=round(combat_zone_poi.coord_y * WORLD_SCALE, 1),
            enabled=game_config.combat_zone.enabled,
        )
    # Dark feature: the catalog and its progress are not advertised while collectibles are off.
    collectible_sets = (
        await collectible_service.set_progress(
            db_session,
            vault_id=vault.id,
            discovered={
                loc.normalized_name: loc.id
                for loc in locations
                if loc.is_unlocked and loc.type != LocationTypeEnum.HOME_VAULT
            },
        )
        if game_config.features.collectibles
        else []
    )

    return VaultMapResponse(
        locations=locations,
        vault_markers=vault_markers,
        player_vaults=player_vaults,
        discovery_routes=discovery_routes,
        explored=explored,
        place_groups=[PlaceGroupRead(**group) for group in load_place_groups()],
        expedition_sites=expedition_sites,
        collectible_sets=collectible_sets,
        combat_zone=combat_zone,
    )


async def _explored(
    db_session: AsyncSession,
    locations: list[WastelandLocationWithDwellers],
    discovery_routes: list[DiscoveryRouteRead],
) -> str:
    """The vault's fog mask as one row-major string of 0/1 tiles, from the payload it ships with."""
    snapshot = await world_snapshot_service.geography(db_session, GENERATOR_VERSION)
    tiles = snapshot.config["width"] if snapshot is not None else WorldConfig().width
    home = next((loc for loc in locations if loc.type == LocationTypeEnum.HOME_VAULT), None)
    mask = world_terrain.explored_mask(
        tiles=tiles,
        home=(home.coord_x, home.coord_y) if home is not None else None,
        known=[
            (loc.coord_x, loc.coord_y)
            for loc in locations
            if loc.type == LocationTypeEnum.HOME_VAULT or loc.is_unlocked
        ],
        trail_points=[(p.coord_x, p.coord_y) for route in discovery_routes for p in route.points],
        # Movement trails (every point location-free) reveal their segments; legacy hops do not.
        travel_routes=[
            [(p.coord_x, p.coord_y) for p in route.points]
            for route in discovery_routes
            if route.points and all(p.location_id is None for p in route.points)
        ],
    )
    return "".join("1" if tile else "0" for tile in mask)


def _site_marker(
    site: SiteDefinition,
    block: SiteBlockState,
    exploration_id: UUID | None = None,
    *,
    spatial: bool = False,
) -> ExpeditionSiteMarkerRead:
    """Project one catalog site plus its journey/anti-farm block state onto the wire."""
    return ExpeditionSiteMarkerRead(
        id=site.id,
        name=site.name,
        flavor=site.flavor,
        coord_x=round(site.coord_x * WORLD_SCALE, 1),
        coord_y=round(site.coord_y * WORLD_SCALE, 1),
        min_dweller_level=site.min_dweller_level,
        room_total=1 if uses_single_scene(site, spatial=spatial) else len(site.rooms),
        cleared=block.cleared,
        cooldown_remaining_seconds=block.cooldown_remaining_seconds,
        block_reason=block.reason,
        exploration_id=exploration_id,
    )


async def _expedition_site_markers(db_session: AsyncSession, vault: Vault) -> list[ExpeditionSiteMarkerRead]:
    """Journey-offered sites across in-progress spatial runs, else the legacy catalog.

    Spatial journeys contribute sites near their traveled trail (consumed ones drop out) with their exploration
    id for routing; legacy journeys keep the catalog with anti-farm cooldowns. Temporary markers expire with the
    journey — no journey, no markers.
    """
    explorations = await exploration_crud.get_by_vault(db_session, vault_id=vault.id, active_only=True)
    spatial = [exploration for exploration in explorations if exploration.heading_degrees is not None]
    if spatial:
        markers: list[ExpeditionSiteMarkerRead] = []
        offered_ids: set[str] = set()
        for exploration in spatial:
            context = await journey_offer_context(db_session, exploration)
            if context is None:
                continue
            for site in load_expedition_sites():
                if site.scenario_only or site.id in offered_ids or not site_is_offered(site, context):
                    continue
                markers.append(_site_marker(site, SiteBlockState(), exploration.id, spatial=True))
                offered_ids.add(site.id)
        return markers
    if not explorations:
        return []
    return [
        _site_marker(site, await site_block_state(db_session, vault.id, site.id))
        for site in load_expedition_sites()
        if not site.scenario_only
    ]
