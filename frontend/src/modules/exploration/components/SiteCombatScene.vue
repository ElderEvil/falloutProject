<script setup lang="ts">
import type { RigAppearance } from '@/modules/dwellers/models/dwellerRig'
import { computed, onUnmounted, watch } from 'vue'
import { useSound } from '@/core/composables/useSound'
import { explorationMusicForScene } from '@/core/audio/soundManifest'
import ArenaRing from '@/modules/rooms/components/ArenaRing.vue'
import { useCombatPlayback } from '@/modules/combat/composables/useCombatPlayback'
import { arenaWeapon, combatSex, combatSoundCues } from '@/modules/combat/models/playback'
import { WASTELAND_SCENES, widestSceneImage } from '../models/wastelandScenes'
import type { SiteRoomView } from '../api/expeditionSite'

const props = defineProps<{
  dwellerAppearance?: RigAppearance | null
  room: Pick<SiteRoomView, 'combat_state' | 'site_name' | 'scene_id' | 'status'> &
    (Pick<SiteRoomView, 'exploration_id' | 'site_id'> | { run_id: string; party_ids: string[] })
  running: boolean
  loading: boolean
  sceneImage?: { src: string; alt: string } | null
}>()
const emit = defineEmits<{ playing: [value: boolean]; skill: [] }>()
const combat = computed(() => props.room.combat_state!)
const { playSound, playMusic } = useSound()
const playback = useCombatPlayback(
  () => ({
    key:
      'run_id' in props.room
        ? props.room.run_id
        : `${props.room.exploration_id}:${props.room.site_id}`,
    health: Object.fromEntries(
      combat.value.fighters.map((fighter) => [fighter.id, fighter.health])
    ),
    events: combat.value.events ?? [],
  }),
  undefined,
  (id) => combat.value.fighters.find((fighter) => fighter.id === id)?.pet,
  {
    play: (sound) => playSound(sound, 'sfx'),
    cues: (event) => {
      const fighter = combat.value.fighters.find((entry) => entry.id === event.action.actor_id)
      return combatSoundCues(event, {
        weapon: fighter ? arenaWeapon(fighter) : undefined,
        sex: combatSex(fighter?.gender),
      })
    },
  }
)
// A quest fight runs on the quest board, inside the vault: no wasteland track to return to.
const sceneMusic = () =>
  'run_id' in props.room ? 'vaultAmbient' : explorationMusicForScene(props.room.scene_id)
let combatMusic = false
// Swap to the source quest-combat loops for the fight, then hand the music bus
// back to the site's own exploration track once playback settles.
watch(
  playback.isPlaying,
  (value) => {
    emit('playing', value)
    combatMusic = value
    playMusic(value ? 'explorationCombat' : sceneMusic())
  },
  { immediate: true }
)
onUnmounted(() => {
  if (combatMusic) playMusic(sceneMusic())
})
const artwork = computed(() =>
  props.room.scene_id && !props.sceneImage ? WASTELAND_SCENES[props.room.scene_id].landscape : null
)
const sceneUrl = computed(
  () => props.sceneImage?.src ?? widestSceneImage(artwork.value?.variants ?? [])?.src
)
const sceneSrcset = computed(() =>
  props.sceneImage
    ? undefined
    : artwork.value?.variants.map((image) => `${image.src} ${image.width}w`).join(', ')
)
const fighters = computed(() =>
  combat.value.fighters.map((fighter) => ({
    ...fighter,
    health: playback.health.value[fighter.id] ?? fighter.health,
  }))
)
const appearances = computed(() => {
  const explorer = combat.value.fighters[0]
  return explorer && props.dwellerAppearance
    ? new Map([[explorer.id, props.dwellerAppearance]])
    : undefined
})
const partySize = computed(() => ('party_ids' in props.room ? props.room.party_ids.length : 1))
const ring = computed(() => ({
  team_a: fighters.value.slice(0, partySize.value),
  team_b: fighters.value.slice(partySize.value),
  match_done: props.room.status !== 'in_room' && !playback.isPlaying.value,
  fight_started: props.running,
  next_attack_team: combat.value.next_attack_team ?? ('A' as const),
}))
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="relative min-h-0 flex-1 [container-type:size]" aria-label="Battlefield space">
      <ArenaRing
        class="absolute top-1/2 left-1/2 w-[min(100cqw,calc(100cqh*50/37))] -translate-x-1/2 -translate-y-1/2 lg:w-[min(100cqw,calc(100cqh*16/9))] short-landscape:w-[min(100cqw,calc(100cqh*16/9))]"
        :state="ring"
        :appearances="appearances"
        :scene-image-url="sceneUrl"
        :scene-srcset="sceneSrcset"
        :wide-scene-image-url="sceneUrl"
        :wide-scene-srcset="sceneSrcset"
        encounter
        contained
        :heading="room.site_name || sceneImage?.alt"
        :team-a-label="partySize > 1 ? 'PARTY' : 'DWELLER'"
        team-b-label="HOSTILES"
        :status-label="
          playback.isPlaying.value
            ? 'ENGAGED'
            : room.status === 'defeated'
              ? 'ESCAPED'
              : room.status === 'cleared'
                ? 'AREA SECURED'
                : running
                  ? 'ENGAGED'
                  : 'READY'
        "
        :skill-enabled="
          !('run_id' in room) &&
          running &&
          !loading &&
          !playback.isPlaying.value &&
          ring.next_attack_team === 'A' &&
          room.status === 'in_room'
        "
        :attacking-fighter-id="playback.active.value?.action.actor_id"
        :active-action="playback.active.value"
        :combat-phase="playback.phase.value"
        :damage-numbers="playback.damageNumbers.value"
        @skill="emit('skill')"
      />
    </div>
  </div>
</template>
