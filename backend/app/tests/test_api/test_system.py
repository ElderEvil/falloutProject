import pytest

from app.core.game_config import FeatureConfig, game_config
from app.schemas.system import FeaturesResponse
from app.services.changelog_service import changelog_service
from app.utils.version import get_app_version


@pytest.mark.asyncio
class TestChangelogEndpoint:
    async def test_get_changelog_success(self, async_client) -> None:
        response = await async_client.get("/system/changelog")

        assert response.status_code == 200
        assert isinstance(response.json(), list)

    async def test_get_latest_changelog_success(self, async_client) -> None:
        response = await async_client.get("/system/changelog/latest")

        assert response.status_code == 200
        data = response.json()
        assert "version" in data
        assert "date" in data
        assert "changes" in data
        # The latest changelog entry MUST match the current app version
        assert data["version"] == get_app_version(), (
            f"Latest changelog version {data['version']!r} does not match get_app_version(). "
            "CHANGELOG.md must be updated when the app version bumps."
        )
        assert isinstance(data["changes"], list), "changes must be a list"

    async def test_get_latest_changelog_empty(self, async_client, monkeypatch) -> None:
        monkeypatch.setattr(changelog_service, "_get_versions", list)
        response = await async_client.get("/system/changelog/latest")
        assert response.status_code == 404
        assert "No changelog entries available" in response.json()["detail"]


# Switches the backend enforces on its own: their endpoints simply return nothing while off.
SERVER_ONLY_SWITCHES = {"collectibles", "emergent_sites", "quest_dungeons", "road_tollbooths", "state_progression"}


def test_every_feature_switch_is_public_or_deliberately_server_only() -> None:
    switches = {name for name, field in FeatureConfig.model_fields.items() if field.annotation is bool}
    # Combat Zone keeps its switch in its own config section.
    public = set(FeaturesResponse.model_fields) - {"combat_zone"}
    assert switches == public | SERVER_ONLY_SWITCHES
    assert not public & SERVER_ONLY_SWITCHES


@pytest.mark.asyncio
class TestFeaturesEndpoint:
    async def test_get_features_reports_current_switches(self, async_client) -> None:
        response = await async_client.get("/system/features")
        assert response.status_code == 200
        assert response.json() == {
            "race_mechanics": True,
            "faction_mechanics": False,
            "world_events": False,
            "vault_diplomacy": False,
            "combat_zone": False,
            "dweller_room_seeking": False,
            "quest_duration_by_party": False,
        }

    async def test_get_features_follows_switch_changes(self, async_client, monkeypatch) -> None:
        monkeypatch.setattr(game_config.features, "faction_mechanics", True)
        response = await async_client.get("/system/features")
        assert response.status_code == 200
        assert response.json()["faction_mechanics"] is True
