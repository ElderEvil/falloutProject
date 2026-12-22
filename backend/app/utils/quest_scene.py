"""Arrival scenes for quests: one setup line and one outcome line per category.

Layer-safe (no DB, no services). Lines are picked from the quest id, so a quest tells the same story
on every run while different quests in a category vary.
"""

import json
from functools import lru_cache
from pathlib import Path
from uuid import UUID

SCENES_FILE = Path(__file__).parent.parent / "data" / "scenes" / "quest_scenes.json"
SCENE_PARTS = ("setup", "success", "failure")


@lru_cache(maxsize=1)
def load_quest_scenes() -> dict[str, dict[str, list[str]]]:
    """Load the scene catalog (cached); every category needs non-empty lines for each part."""
    with SCENES_FILE.open(encoding="utf-8") as f:
        scenes: dict[str, dict[str, list[str]]] = json.load(f)
    if "default" not in scenes:
        raise ValueError("quest_scenes.json needs a 'default' category")
    for category, parts in scenes.items():
        for part in SCENE_PARTS:
            if not parts.get(part) or not all(isinstance(line, str) and line.strip() for line in parts[part]):
                raise ValueError(f"quest_scenes.json: '{category}' needs non-empty '{part}' lines")
    return scenes


def quest_scene(quest_id: UUID, category: str | None, *, success: bool) -> str:
    """The quest's arrival scene: its setup line, then the success or failure line."""
    scenes = load_quest_scenes()
    parts = scenes.get(category or "", scenes["default"])
    outcome = parts["success" if success else "failure"]
    return f"{parts['setup'][quest_id.int % len(parts['setup'])]} {outcome[quest_id.int % len(outcome)]}"
