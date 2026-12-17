"""One predicate for "may this vault be raided", shared by the atlas and the launch path.

The atlas must never offer a raid the service would refuse, and a vault the atlas hides must not be
reachable by posting its id. Both sides call this function so they cannot drift apart.

Power is deliberately absent: it depends on the attacker's chosen party, which the atlas does not
know. The raid sheet warns and the launch path enforces it.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta
from uuid import UUID

#: Defaults mirror ``DiplomacyConfig``; callers pass the live config values.
NEW_VAULT_HOURS = 24
MIN_RAIDABLE_DWELLERS = 10


def is_abandoned(last_seen_at: datetime | None, *, now: datetime, frozen_after_days: int) -> bool:
    """The owner has been away past the tick freeze; a vault with no game state is never abandoned."""
    return last_seen_at is not None and now - last_seen_at > timedelta(days=frozen_after_days)


def raid_block_reason(
    *,
    now: datetime,
    viewer_vault_id: UUID,
    viewer_owner_id: UUID | None,
    viewer_mode: str,
    target_vault_id: UUID,
    target_mode: str,
    target_owner_id: UUID | None,
    target_scenario_key: str | None,
    target_incidents_disabled: bool,
    target_created_at: datetime | None,
    target_dweller_count: int,
    target_shielded_until: datetime | None,
    target_has_incoming_raid: bool = False,
    target_is_deleted: bool = False,
    has_slot: bool = True,
    new_vault_hours: int = NEW_VAULT_HOURS,
    min_dwellers: int = MIN_RAIDABLE_DWELLERS,
    viewer_has_active_raid: bool = False,
    viewer_last_raid_at: datetime | None = None,
    raid_cooldown_hours: int = 0,
) -> str | None:
    """``None`` when the raid is legal, otherwise the sentence the player sees."""
    if target_vault_id == viewer_vault_id:
        return "This is your own vault."
    if viewer_owner_id is not None and viewer_owner_id == target_owner_id:
        return "That vault belongs to your own account."
    # The launch path refuses these before it looks at the target, so every marker
    # reads as blocked while they hold. Mirror them here or the atlas offers a
    # raid that can only end in a 409.
    if viewer_has_active_raid:
        return "Your vault already has a raid in the field."
    if raid_cooldown_hours and viewer_last_raid_at is not None:
        remaining = viewer_last_raid_at + timedelta(hours=raid_cooldown_hours) - now
        if remaining > timedelta():
            return f"Cooling down: raid again in {math.ceil(remaining.total_seconds() / 60)} min."
    if target_is_deleted or not has_slot:
        return "That vault is not on the atlas."
    if target_owner_id is None:
        return "That vault has no overseer."
    if target_scenario_key or target_incidents_disabled:
        return "That is a test vault."
    if target_mode != viewer_mode:
        # Name the viewer's mode: the sentence has to say what *the reader* can do.
        return f"{viewer_mode.title()} vaults can only raid {viewer_mode} vaults."
    if target_has_incoming_raid:
        return "Another raid is already heading here."
    if target_shielded_until is not None and target_shielded_until > now:
        hours = math.ceil((target_shielded_until - now) / timedelta(hours=1))
        return f"Shielded for {hours} h."
    if new_vault_hours and target_created_at is not None and now - target_created_at < timedelta(hours=new_vault_hours):
        return f"Too new: vaults are safe for their first {new_vault_hours} h."
    if target_dweller_count < min_dwellers:
        return f"Too small: {min_dwellers} dwellers required."
    return None
