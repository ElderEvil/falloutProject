# Progression

Dweller progression module covering training queues, quest management, and vault objectives. Includes training room assignment, quest party selection, and objective tracking with debug overlays.

## Routes

- `/vault/:id/training` — TrainingView
- `/vault/:id/quests` — QuestsView (reward claims can open via `?claimQuest=<id>`)
- `/vault/:id/objectives` — ObjectivesView
- `/dev/quest-places` — quest-place plate artwork preview (dev only)

## Key Files

- `views/TrainingView.vue` — training queue and assignment view
- `views/QuestsView.vue` — quest listing view
- `views/ObjectivesView.vue` — vault objectives tracking view
- `stores/training.ts` — training state management
- `stores/quest.ts` — quest state management
- `stores/objectives.ts` — objectives state management
- `components/ObjectiveCard.vue` — objective display card
- `components/QuestCard.vue` — compact quest card; every card has the same tile (place plate or category icon) and shows a button only when there is something to press
- `components/QuestDetailRow.vue` — labelled row shared by needs, rewards and party
- `components/QuestDungeonModal.vue` — interactive dungeon rooms, APK room scene backdrop and dialogue beats
- `components/QuestRoomScene.vue` — renders an extracted APK quest room scene
- `models/questPlaces.ts` — explicit APK quest-place catalog and quest mapping
- `models/questRooms.ts` — APK quest room scene lookup and explicit dungeon-room mapping
- `models/questDialogues.ts` — APK conversation lookup for catalog quests
- `views/QuestPlacesPreview.vue` — dev preview for the six original quest-place plates
- `components/QuestRewardsModal.vue` — quest reward claim dialog
- `components/PartySelectionModal.vue` — quest party selection dialog
- `components/training/TrainingQueuePanel.vue` — training queue display
- `components/training/TrainingRoomModal.vue` — training room assignment modal

## Quest place plates

`scripts/extract_quest_places.py` extracts the six original 283×160 RGBA `Quest_*` textures
from the APK into `frontend/public/assets/quest-places/` as lossless WebP and regenerates
`models/questPlacePlates.json`. `models/questPlaces.ts` owns the explicit place mapping:
`chain_id:chain_order` steps and exact single-stage titles. Map a quest only
when its text names one of the six places. Unmapped
quests show their category icon in the same tile; matching never infers a place from a
quest title or description.

## Quest room scenes and dialogue

`scripts/extract_quest_rooms.py` renders 89 APK quest room prefabs into
`frontend/public/assets/quest-rooms/` and writes `models/questRoomScenes.json`.
`models/questRooms.ts` maps each authored interactive dungeon room (keyed by quest title and
backend room label) to one of those scenes; `QuestDungeonModal.vue` uses the scene as the
waiting/non-combat preview and as the `SiteCombatScene` battlefield backdrop.

`scripts/extract_quest_dialogues.py` reads the APK's `QuestLoc_*` localization table and writes
the six interactive dungeon quests' conversation beats into `models/questDialogues.json` (about
8 KB). Each beat keeps sequential NPC start lines and the alternative party/NPC reply pairs
separate; `QuestDialogue.vue` lets the player pick which question to ask. `models/questRooms.ts` also maps each beat
to the room where it belongs, and `QuestDungeonModal.vue` shows it after the room options and
hides it during combat to keep the phone landscape layout compact.
