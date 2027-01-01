#!/usr/bin/env python3
# ruff: noqa: BLE001
r"""Extract English quest conversation lines from the APK localization table.

The APK's ``resources.assets`` carries one large localization MonoBehaviour with
``QuestLoc_*`` keys in six languages. Quest definitions in
``backend/app/data/quests`` already use those names, descriptions and objectives;
this script collects the per-quest conversation and raider lines for every
catalog quest whose title matches an APK quest name and writes:

- ``frontend/src/modules/progression/models/questDialogues.json``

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
DEFAULT_OUT = ROOT / "frontend/src/modules/progression/models/questDialogues.json"
DEFAULT_QUEST_ROOT = ROOT / "backend/app/data/quests"
SOURCE = (
    "Fallout Shelter 2.8.0 Android APK resources.assets QuestLoc localization table"
)
KEY_RE = re.compile(rb"QuestLoc_[A-Za-z0-9_]+")
CONVERSATION_RE = re.compile(r"^Conversation_(\d+)_(NPCStart|Team|NPCEnd)_(\d+)$")
RAIDER_RE = re.compile(r"^RaiderLine_(\d+)$")
PHASES = ("NPCStart", "Team", "NPCEnd")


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


def load_catalog_titles(quest_root: Path) -> list[str]:
    """Collect distinct quest titles from the backend quest JSON catalog."""
    titles: set[str] = set()
    for path in sorted(quest_root.rglob("*.json")):
        data: Any = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict) and "quests" in data:
            entries = data["quests"]
        elif isinstance(data, list):
            entries = data
        elif isinstance(data, dict) and "quest_name" in data:
            entries = [data]
        else:
            entries = []
        for entry in entries:
            if isinstance(entry, dict) and isinstance(entry.get("quest_name"), str):
                titles.add(entry["quest_name"])
    return sorted(titles, key=str.lower)


def build_dialogues(
    strings: dict[str, str],
    catalog_titles: list[str],
) -> dict[str, dict[str, Any]]:
    """Group APK conversation/raider lines under matching catalog quest titles."""
    names_by_title: dict[str, str] = {}
    for key, value in strings.items():
        if key.endswith("_QuestName"):
            prefix = key[len("QuestLoc_") : -len("_QuestName")]
            names_by_title.setdefault(value.strip().lower(), prefix)

    dialogues: dict[str, dict[str, Any]] = {}
    for title in catalog_titles:
        prefix = names_by_title.get(title.strip().lower())
        if prefix is None:
            continue
        prefix_key = f"QuestLoc_{prefix}_"
        conversations: dict[int, list[tuple[int, str, str]]] = {}
        raider_lines: list[tuple[int, str]] = []
        for key, value in strings.items():
            if not key.startswith(prefix_key):
                continue
            suffix = key[len(prefix_key) :]
            conversation = CONVERSATION_RE.search(suffix)
            if conversation:
                step = int(conversation.group(1))
                phase_index = PHASES.index(conversation.group(2))
                line_index = int(conversation.group(3))
                speaker = "party" if conversation.group(2) == "Team" else "npc"
                conversations.setdefault(step, []).append(
                    (phase_index, line_index, speaker, value)
                )
                continue
            raider = RAIDER_RE.search(suffix)
            if raider:
                raider_lines.append((int(raider.group(1)), value))
        if not conversations and not raider_lines:
            continue
        entry: dict[str, Any] = {
            "apk_id": prefix,
            "title": title,
            "conversations": [
                {
                    "step": step,
                    "lines": [
                        {"speaker": speaker, "text": text}
                        for _, _, speaker, text in sorted(lines)
                    ],
                }
                for step, lines in sorted(conversations.items())
            ],
        }
        if raider_lines:
            entry["raider_lines"] = [
                text for _, text in sorted(raider_lines, key=lambda item: item[0])
            ]
        dialogues[title.strip().lower()] = entry
    return dialogues


def main() -> None:
    """Extract and write the quest dialogue catalog."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=room_art.DEFAULT_BUNDLE)
    parser.add_argument("--quest-root", type=Path, default=DEFAULT_QUEST_ROOT)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()

    bundle = room_art.ApkBundle(args.bundle)
    strings = parse_english_strings(find_localization_raw(bundle))
    titles = load_catalog_titles(args.quest_root)
    dialogues = build_dialogues(strings, titles)
    lines = sum(
        len(conversation["lines"])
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
        f"{len(dialogues)} quests, {lines} conversation lines -> {args.out.relative_to(ROOT)}"
    )


if __name__ == "__main__":
    main()
