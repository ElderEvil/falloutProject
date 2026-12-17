"""The shared raid predicate: every sentence the atlas shows comes from here.

Latitude: the atlas must never offer a raid the launch path would refuse, so a rail
that exists in ``raid_service`` has a sentence in this module too.
"""

from datetime import timedelta
from typing import Any
from uuid import uuid4

from app.utils.pvp_targets import raid_block_reason
from app.utils.time import utcnow

NOW = utcnow()
VIEWER = uuid4()
VIEWER_OWNER = uuid4()
TARGET = uuid4()


def reason(**overrides: Any) -> str | None:
    kwargs: dict[str, Any] = {
        "now": NOW,
        "viewer_vault_id": VIEWER,
        "viewer_owner_id": VIEWER_OWNER,
        "viewer_mode": "standard",
        "target_vault_id": TARGET,
        "target_mode": "standard",
        "target_owner_id": uuid4(),
        "target_scenario_key": None,
        "target_incidents_disabled": False,
        "target_created_at": NOW - timedelta(days=30),
        "target_dweller_count": 20,
        "target_shielded_until": None,
        "new_vault_hours": 24,
        "min_dwellers": 10,
    }
    kwargs.update(overrides)
    return raid_block_reason(**kwargs)


def test_a_plain_neighbour_is_raidable() -> None:
    assert reason() is None


def test_own_vault_is_refused() -> None:
    assert reason(target_vault_id=VIEWER) == "This is your own vault."


def test_a_same_owner_target_is_refused() -> None:
    # One account's two vaults are not opponents: launch, recon and the atlas share this rule.
    assert reason(target_owner_id=VIEWER_OWNER) == "That vault belongs to your own account."


def test_a_raid_already_in_the_field_blocks_every_marker() -> None:
    # The service refuses this before it looks at the target, so no marker may offer it.
    assert reason(viewer_has_active_raid=True) == "Your vault already has a raid in the field."


def test_the_mode_mismatch_names_the_viewer_s_mode() -> None:
    # A survival viewer reading a standard marker must be told what survival can do, not the target.
    assert reason(viewer_mode="survival", target_mode="standard") == "Survival vaults can only raid survival vaults."
    assert reason(viewer_mode="standard", target_mode="survival") == "Standard vaults can only raid standard vaults."


def test_the_cooldown_blocks_the_atlas_the_way_the_launch_path_does() -> None:
    assert (
        reason(viewer_last_raid_at=NOW - timedelta(hours=1), raid_cooldown_hours=6)
        == "Cooling down: raid again in 300 min."
    )


def test_the_cooldown_lifts_once_the_window_passes() -> None:
    assert reason(viewer_last_raid_at=NOW - timedelta(hours=7), raid_cooldown_hours=6) is None


def test_viewer_rails_win_over_a_target_that_is_also_blocked() -> None:
    # A single reason is shown: the player's own state comes first, so the fix is obvious.
    assert reason(viewer_has_active_raid=True, target_dweller_count=1) == "Your vault already has a raid in the field."
