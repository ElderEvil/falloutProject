"""One rarity per authored item name.

Quests authored Nuka-Cola Quantum as common (15 entries) and rare (9), so one cola arrived as
two storage stacks. Rarity is part of an item's identity, not a per-quest choice; the grant
path enforces the canonical map, and this guard keeps the authoring from drifting again.
"""

import json
from collections import defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parents[2] / "data"


def _authored_rarities() -> dict[str, set[str]]:
    rarities: dict[str, set[str]] = defaultdict(set)
    for path in DATA.glob("quests/**/*.json"):
        payload = json.loads(path.read_text(encoding="utf-8"))
        for quest in payload if isinstance(payload, list) else [payload]:
            if not isinstance(quest, dict):
                continue
            for reward in quest.get("quest_rewards") or []:
                if not isinstance(reward, dict):
                    continue
                item_data = reward.get("item_data") or {}
                name = str(item_data.get("name") or "")
                rarity = str(item_data.get("rarity") or "")
                if name and rarity:
                    rarities[name].add(rarity)
    return rarities


def test_no_item_is_authored_with_two_rarities() -> None:
    split = {name: sorted(values) for name, values in _authored_rarities().items() if len(values) > 1}
    assert split == {}, f"one item, two storage stacks: {split}"
