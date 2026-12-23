"""Player objective claims must validate progress, assignment and ownership."""

from unittest.mock import patch
from uuid import UUID, uuid4

import pytest

from app import crud
from app.api.deps import get_current_active_user
from app.models.objective import Objective
from app.models.vault_objective import VaultObjectiveProgressLink
from app.schemas.user import UserCreate
from app.services.rewards import resources, settlement
from app.tests.factory.users import create_fake_user
from main import app


@pytest.fixture(name="owner")
def owner_fixture(user):
    app.dependency_overrides[get_current_active_user] = lambda: user
    try:
        yield user
    finally:
        app.dependency_overrides.pop(get_current_active_user, None)


@pytest.mark.parametrize("progress", [0, 2])
async def test_owner_claims_only_ready_rewards(async_client, async_session, owner, vault, progress) -> None:
    objective = Objective(
        challenge="Collect two caps",
        reward="50 caps",
        category="daily",
        target_amount=2,
        objective_type="collect",
        target_entity={"resource_type": "caps"},
    )
    link = VaultObjectiveProgressLink(vault_id=vault.id, objective_id=objective.id, progress=progress, total=2)
    async_session.add_all([objective, link])
    await async_session.commit()
    initial_caps = vault.bottle_caps
    response = await async_client.post(f"/objectives/{vault.id}/{objective.id}/claim")
    assert response.status_code == (200 if progress == 2 else 400), response.text
    await async_session.refresh(vault)
    await async_session.refresh(link)
    assert vault.bottle_caps == initial_caps + (50 if progress == 2 else 0)
    assert link.is_completed == (progress == 2)
    if progress == 2:
        assert response.json()["is_completed"] is True
        assert response.json().get("recruited_dweller_id") is None
        repeat = await async_client.post(f"/objectives/{vault.id}/{objective.id}/claim")
        assert repeat.status_code == 409
        await async_session.refresh(vault)
        assert vault.bottle_caps == initial_caps + 50


async def test_claim_identifies_the_new_resident_even_with_a_namesake(
    async_client, async_session, owner, vault, dweller
) -> None:
    dweller.first_name, dweller.last_name = "Juno", "Pike"
    objective = Objective(challenge="Build housing", reward="dweller:Juno Pike", category="starter")
    link = VaultObjectiveProgressLink(vault_id=vault.id, objective_id=objective.id, progress=1, total=1)
    async_session.add_all([objective, link])
    await async_session.commit()

    response = await async_client.post(f"/objectives/{vault.id}/{objective.id}/claim")
    assert response.status_code == 200, response.text
    recruit = await crud.dweller.get(async_session, UUID(response.json()["recruited_dweller_id"]))
    assert recruit.id != dweller.id
    assert recruit.vault_id == vault.id
    assert (recruit.first_name, recruit.last_name) == ("Juno", "Pike")


async def test_objective_claim_rejects_foreign_vault_and_unassigned_objective(
    async_client, async_session, user, vault
) -> None:
    foreign_user = await crud.user.create(async_session, obj_in=UserCreate(**create_fake_user()))
    app.dependency_overrides[get_current_active_user] = lambda: foreign_user
    try:
        assert (await async_client.post(f"/objectives/{vault.id}/{uuid4()}/claim")).status_code == 404
        app.dependency_overrides[get_current_active_user] = lambda: user
        assert (await async_client.post(f"/objectives/{vault.id}/{uuid4()}/claim")).status_code == 404
    finally:
        app.dependency_overrides.pop(get_current_active_user, None)


async def test_earned_starter_state_is_claimable_in_any_order(
    async_client, async_session, owner, vault, dweller
) -> None:
    objectives = [
        Objective(
            challenge=f"Population step {sequence}",
            reward="50 caps",
            category="starter",
            sequence=sequence,
            objective_type="reach",
            target_entity={"reach_type": "dweller_count"},
            target_amount=1,
        )
        for sequence in range(2)
    ]
    links = [VaultObjectiveProgressLink(vault_id=vault.id, objective_id=o.id, total=1) for o in objectives]
    async_session.add_all([*objectives, *links])
    await async_session.commit()
    listed = await async_client.get(f"/objectives/{vault.id}/")
    current = next(item for item in listed.json() if item["id"] == str(objectives[0].id))
    assert current["progress"] == 1
    await async_session.refresh(links[0])
    assert links[0].progress == 0  # GET does not write.
    later_claim = await async_client.post(f"/objectives/{vault.id}/{objectives[1].id}/claim")
    assert later_claim.status_code == 200, later_claim.text
    current_claim = await async_client.post(f"/objectives/{vault.id}/{objectives[0].id}/claim")
    assert current_claim.status_code == 200, current_claim.text


async def test_retired_starter_reward_stays_claimable(async_client, async_session, owner, vault) -> None:
    active = Objective(
        challenge="Active step",
        reward="50 caps",
        category="starter",
        sequence=0,
        objective_type="reach",
        target_entity={"reach_type": "dweller_count"},
        target_amount=99,
    )
    retired = Objective(
        challenge="Withdrawn step",
        reward="75 caps",
        category="starter",
        sequence=None,
        objective_type=None,
        target_entity={},
        target_amount=1,
    )
    async_session.add_all(
        [
            active,
            retired,
            VaultObjectiveProgressLink(vault_id=vault.id, objective_id=active.id, total=1),
            VaultObjectiveProgressLink(vault_id=vault.id, objective_id=retired.id, progress=1, total=1),
        ]
    )
    await async_session.commit()
    response = await async_client.post(f"/objectives/{vault.id}/{retired.id}/claim")
    assert response.status_code == 200, response.text


async def test_failed_claim_rolls_back_reward_and_keeps_objective_claimable(
    async_client, async_session, owner, vault
) -> None:
    objective = Objective(challenge="Earn a cap", reward="50 caps", category="daily")
    link = VaultObjectiveProgressLink(vault_id=vault.id, objective_id=objective.id, progress=1, total=1)
    async_session.add_all([objective, link])
    await async_session.commit()
    initial_caps = vault.bottle_caps
    vault_id, objective_id = vault.id, objective.id

    async def fail_after_credit(db_session, target_vault_id, _link):
        await resources.grant_caps(db_session, target_vault_id, 50)
        raise RuntimeError("reward delivery failed")

    with (
        patch.object(settlement, "process_objective_reward", side_effect=fail_after_credit),
        pytest.raises(RuntimeError, match="reward delivery failed"),
    ):
        await async_client.post(f"/objectives/{vault_id}/{objective_id}/claim")
    await async_session.refresh(vault)
    await async_session.refresh(link)
    assert vault.bottle_caps == initial_caps
    assert link.is_completed is False
    assert link.progress == 1


async def test_admin_progress_and_assign_random_keep_the_link_wire_shape(
    async_client, async_session, superuser_token_headers, vault
) -> None:
    objective = Objective(challenge="Collect two caps", reward="50 caps", category="daily", target_amount=2)
    async_session.add(objective)
    await async_session.commit()

    progress = await async_client.post(
        f"/objectives/{vault.id}/{objective.id}/progress", params={"progress": 1}, headers=superuser_token_headers
    )
    assert progress.status_code == 200, progress.text
    body = progress.json()
    assert set(body) == {
        "vault_id",
        "objective_id",
        "progress",
        "total",
        "is_completed",
        "is_locked",
        "credited_dweller_ids",
        "reward_snapshot",
    }
    assert body["progress"] == 1

    assigned = await async_client.post(
        f"/objectives/{vault.id}/assign-random", params={"count": 1}, headers=superuser_token_headers
    )
    assert assigned.status_code == 200, assigned.text
    assert set(assigned.json()) == {"assigned", "message"}
