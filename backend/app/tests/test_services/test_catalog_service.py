"""Glowing Ghoul wiring: one difficulty-4 catalog row, reachable, and rare by scene pool."""

from app.core.enums import ExpeditionSceneId
from app.services.catalog_service import SITE_ENEMY_POOLS, list_site_enemies, load_enemies

GLOWING_GHOUL_SCENES = frozenset(
    {
        ExpeditionSceneId.SUBWAY_STATION,
        ExpeditionSceneId.GLOOMWATER_BOG,
        ExpeditionSceneId.GLOOMWATER_BOG_NIGHT,
        ExpeditionSceneId.ARCTIC_RESEARCH_STATION,
    }
)


def test_glowing_ghoul_is_a_difficulty_four_enemy_above_the_feral_ghoul():
    entry = next(enemy for enemy in load_enemies() if enemy["name"] == "Glowing Ghoul")
    assert (entry["difficulty"], entry["min_damage"], entry["max_damage"]) == (4, 22, 42)

    site_enemies = {enemy["key"]: enemy for enemy in list_site_enemies()}
    assert site_enemies["glowing-ghoul"]["name"] == "Glowing Ghoul"
    assert (
        site_enemies["feral-ghoul"]["power"]
        < site_enemies["glowing-ghoul"]["power"]
        < site_enemies["deathclaw"]["power"]
    )


def test_glowing_ghoul_is_only_in_the_irradiated_scene_pools():
    scenes = {scene for scene, pool in SITE_ENEMY_POOLS.items() if "glowing-ghoul" in pool}
    assert scenes == GLOWING_GHOUL_SCENES
