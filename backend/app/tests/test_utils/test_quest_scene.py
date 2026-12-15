from uuid import uuid4

import pytest

from app.utils.quest_scene import load_quest_scenes, quest_scene


def test_every_category_has_setup_success_and_failure_lines() -> None:
    scenes = load_quest_scenes()
    assert {"combat", "exploration", "collection", "default"} <= scenes.keys()
    for parts in scenes.values():
        assert all(
            parts[part] and all(line.strip() for line in parts[part]) for part in ("setup", "success", "failure")
        )


@pytest.mark.parametrize("success", [True, False])
def test_a_quest_tells_the_same_category_story_every_time(success: bool) -> None:
    quest_id = uuid4()
    scene = quest_scene(quest_id, "combat", success=success)
    combat = load_quest_scenes()["combat"]

    assert scene == quest_scene(quest_id, "combat", success=success)
    assert any(scene.startswith(line) for line in combat["setup"])
    assert any(scene.endswith(line) for line in combat["success" if success else "failure"])


@pytest.mark.parametrize("category", [None, "building"])
def test_unknown_categories_fall_back_to_the_default_scene(category: str | None) -> None:
    scene = quest_scene(uuid4(), category, success=False)
    assert any(scene.endswith(line) for line in load_quest_scenes()["default"]["failure"])
