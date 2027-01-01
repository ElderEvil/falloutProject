#!/usr/bin/env python3
# ruff: noqa: BLE001
r"""Extract English quest conversation lines for interactive dungeon quests.

The APK's ``resources.assets`` carries one large localization MonoBehaviour with
``QuestLoc_*`` keys in six languages. This script reads the authored interactive
dungeon quest titles from ``backend/app/data/exploration/quest_dungeons.json``,
matches them to APK quest names and writes their conversation beats to:

- ``frontend/src/modules/progression/models/questDialogues.json``

Conversations contain sequential NPC start lines and alternative party/NPC reply
pairs, preserving the APK authoring so the UI can render one reply pair per beat.

Requires UnityPy and Pillow/NumPy (through ``extract_room_art``)::

    uv run --with UnityPy --with pillow --with numpy python \
        scripts/extract_quest_dialogues.py \
        --bundle /home/elder/Downloads/fallout-shelter-apk/merged/assets/bin/Data/data.unity3d
"""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import extract_room_art as room_art

ROOT = SCRIPT_DIR.parent
DEFAULT_DUNGEONS = ROOT / "backend/app/data/exploration/quest_dungeons.json"
DEFAULT_OUT = ROOT / "frontend/src/modules/progression/models/questDialogues.json"
SOURCE = (
    "Fallout Shelter 2.8.0 Android APK resources.assets QuestLoc localization table"
)
KEY_RE = re.compile(rb"QuestLoc_[A-Za-z0-9_]+")
CONVERSATION_RE = re.compile(r"^Conversation_(\d+)_(NPCStart|Team|NPCEnd)_(\d+)$")


def find_localization_raw(bundle: room_art.ApkBundle) -> bytes:
    """Find the large localization MonoBehaviour holding the QuestLoc table."""
    for obj in bundle.files["resources.assets"].objects.values():
        if obj.type.name != "MonoBehaviour":
            continue
        try:
            name = obj.peek_name() or ""
        except Exception:
            name = ""
        if name:
            continue
        raw = bytes(obj.get_raw_data())
        if len(raw) > 1_000_000 and b"QuestLoc_" in raw:
            return raw
    raise RuntimeError("QuestLoc localization table not found in resources.assets")


def parse_english_strings(raw: bytes) -> dict[str, str]:
    """Read the first (English) length-prefixed string after each key."""
    result: dict[str, str] = {}
    for match in KEY_RE.finditer(raw):
        key = match.group().decode("ascii")
        if key in result:
            continue
        start = match.end()
        for offset in range(64):
            position = start + offset
            if position + 4 > len(raw):
                break
            length = struct.unpack_from("<I", raw, position)[0]
            if not 0 < length <= 2000 or position + 4 + length > len(raw):
                continue
            try:
                value = raw[position + 4 : position + 4 + length].decode("utf-8")
            except UnicodeDecodeError:
                continue
            if "\x00" in value or not all(
                character in "\n\t\r" or ord(character) >= 32 for character in value
            ):
                continue
            result[key] = value
            break
    return result


def build_dialogues(
    strings: dict[str, str],
    dungeon_titles: list[str],
) -> dict[str, dict[str, Any]]:
    """Group APK conversation beats under matching interactive dungeon titles."""
    names_by_title: dict[str, str] = {}
    for key, value in strings.items():
        if key.endswith("_QuestName"):
            prefix = key[len("QuestLoc_") : -len("_QuestName")]
            names_by_title.setdefault(value.strip().lower(), prefix)

    dialogues: dict[str, dict[str, Any]] = {}
    for title in dungeon_titles:
        prefix = names_by_title.get(title.strip().lower())
        if prefix is None:
            continue
        prefix_key = f"QuestLoc_{prefix}_"
        steps: dict[int, dict[str, dict[int, str]]] = {}
        for key, value in strings.items():
            if not key.startswith(prefix_key):
                continue
            match = CONVERSATION_RE.search(key[len(prefix_key) :])
            if match is None:
                continue
            step = int(match.group(1))
            phase, index = match.group(2), int(match.group(3))
            bucket = steps.setdefault(
                step, {"npc_start": {}, "party": {}, "npc_end": {}}
            )
            bucket[
                "npc_start"
                if phase == "NPCStart"
                else "party"
                if phase == "Team"
                else "npc_end"
            ][index] = value
        conversations = []
        for step, buckets in sorted(steps.items()):
            npc_start = [text for _, text in sorted(buckets["npc_start"].items())]
            reply_indexes = sorted(set(buckets["party"]) | set(buckets["npc_end"]))
            replies = []
            for index in reply_indexes:
                reply: dict[str, str] = {}
                if index in buckets["party"]:
                    reply["party"] = buckets["party"][index]
                if index in buckets["npc_end"]:
                    reply["npc"] = buckets["npc_end"][index]
                replies.append(reply)
            if npc_start or replies:
                conversations.append(
                    {"step": step, "npc_start": npc_start, "replies": replies}
                )
        if conversations:
            dialogues[title.strip().lower()] = {
                "apk_id": prefix,
                "title": title,
                "conversations": conversations,
            }
    return dialogues


def main() -> None:
    """Extract and write the interactive dungeon dialogue catalog."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=room_art.DEFAULT_BUNDLE)
    parser.add_argument("--dungeons", type=Path, default=DEFAULT_DUNGEONS)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()

    bundle = room_art.ApkBundle(args.bundle)
    strings = parse_english_strings(find_localization_raw(bundle))
    dungeon_titles = list(json.loads(args.dungeons.read_text(encoding="utf-8")))
    dialogues = build_dialogues(strings, dungeon_titles)
    lines = sum(
        len(conversation["npc_start"]) + len(conversation["replies"])
        for entry in dialogues.values()
        for conversation in entry["conversations"]
    )
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(
            {"source": SOURCE, "quests": dialogues},
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )
    print(
        f"{len(dialogues)} quests, {lines} dialogue beats -> {args.out.relative_to(ROOT)}"
    )


if __name__ == "__main__":
    main()
