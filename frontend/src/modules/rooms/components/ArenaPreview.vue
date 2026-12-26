<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watchEffect } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { Input } from '@/core/components/ui/input'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import { getDwellerBodySize } from '@/modules/dwellers/models/dweller'
import {
  creatureSeed,
  getCreatureImagePath,
  getCreatureHoverClass,
  getCreatureRigKey,
  raiderLookFor,
  RAIDER_WEAPONS,
  type RaiderLook,
} from '@/core/utils/creatureAssets'
import { getStaticImageUrl } from '@/core/utils/image'
import CombatSkillIcon from '@/modules/combat/components/CombatSkillIcon.vue'
import CombatPet from '@/modules/combat/components/CombatPet.vue'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { arenaRigModel, type FighterAppearances } from '@/modules/dwellers/models/dwellerRig'
import {
  arenaWeapon,
  combatActorClip,
  creatureCombatClip,
  raiderCombatClip,
  type CombatSkillIcon as SkillIconKey,
  type PlayingCombatAction,
} from '@/modules/combat/models/playback'
import { creatureRoutineClip } from '@/modules/combat/models/creatureMotion'
import type { ArenaCreature, ArenaRosterEntry } from '../api/arena'
import { creatureKeyOf, type ArenaSlotFighter, type ArenaTeamSide } from '../models/arena'
import type { ArenaMatchDraft } from '../composables/useArenaMatchDraft'
import { useFallbackImage } from '../composables/useFallbackImage'
import ArenaRing from './ArenaRing.vue'
import CombatantMeters from './CombatantMeters.vue'
import RoomTabs from './RoomTabs.vue'

const props = withDefaults(
  defineProps<{
    appearances?: FighterAppearances
    match: ArenaMatchDraft
    sceneImageUrl?: string | null
    skillsEnabled?: boolean
    pendingSkills?: Set<string>
    attackingTeam?: 'A' | 'B' | null
    attackingFighterId?: string | null
    damageNumbers?: Array<{ id: number; fighterId: string; amount: number }>
    skillBurst?: { id: string; message: string; icon?: SkillIconKey | null } | null
    activeAction?: PlayingCombatAction | null
    combatPhase?: 'prepare' | 'impact' | null
  }>(),
  {
    sceneImageUrl: null,
    skillsEnabled: true,
    pendingSkills: () => new Set<string>(),
    attackingTeam: null,
    attackingFighterId: null,
    damageNumbers: () => [],
    skillBurst: null,
  }
)
const emit = defineEmits<{
  skill: [fighterId: string]
  viewDweller: [dwellerId: string]
}>()
const state = computed(() => props.match.roomState)
const showingResult = computed(() => props.match.stage === 'fight' && props.match.isDone)
const { url: scene, onError: imageFailed } = useFallbackImage(() => [props.sceneImageUrl])
const search = ref('')
const tab = ref<string | number>('work')
const picking = computed(() => !!props.match.openPicker || props.match.creaturePickerOpen)
const tabs = computed(() => [
  { value: 'work', label: 'Match' },
  // The list of fighters needs the room more than a tab bar does.
  ...(picking.value
    ? []
    : [{ value: 'journal', label: `Journal ${state.value?.events.length ?? 0}` }]),
])
const fighterPicker = ref<HTMLElement | null>(null)
const opponentPicker = ref<HTMLElement | null>(null)
let pickerTriggerId: string | null = null
const slotId = (side: ArenaTeamSide, index: number) =>
  `arena-slot-${props.match.roomState?.room_id}-${side}-${index}`
const closePickers = async () => {
  props.match.closePickers()
  await nextTick()
  if (pickerTriggerId) document.getElementById(pickerTriggerId)?.focus()
}
const catalogOpponents = computed(() => ['hunt', 'training'].includes(props.match.mode))
const teams = computed(() => [
  { side: 'A' as const, fighters: props.match.teamA, slots: props.match.slotKeysA },
  { side: 'B' as const, fighters: props.match.teamB, slots: props.match.slotKeysB },
])
const isPerson = (fighter: ArenaSlotFighter) => !fighter.is_creature && !fighter.is_robot
const bodySizeFor = (fighter: ArenaSlotFighter) =>
  getDwellerBodySize({
    age_group: fighter.age_group,
    visual_attributes: fighter.race ? { race: fighter.race } : null,
  })
defineExpose({ bodySizeFor })
const isOpponent = (side: ArenaTeamSide) => side === 'B' && catalogOpponents.value
const slotLabel = (side: ArenaTeamSide, index: number) =>
  isOpponent(side)
    ? `Select ${props.match.mode === 'training' ? 'bot' : 'creature'} ${index + 1} for Team B`
    : `Select fighter ${index + 1} for Team ${side}`
const activateSlot = async (side: ArenaTeamSide, index: number) => {
  if (!props.match.canChangeFighters) return
  tab.value = 'work'
  search.value = ''
  pickerTriggerId = slotId(side, index)
  if (isOpponent(side)) props.match.toggleCreaturePicker(index)
  else {
    const slot = teams.value.find((team) => team.side === side)?.slots[index]
    if (slot) props.match.togglePicker(slot)
  }
  await nextTick()
  if (props.match.openPicker) {
    fighterPicker.value?.querySelector('input')?.focus({ preventScroll: true })
    fighterPicker.value?.scrollIntoView?.({ block: 'nearest' })
  } else if (props.match.creaturePickerOpen)
    opponentPicker.value?.querySelector<HTMLButtonElement>('.picker-option')?.focus()
}
const clearSlot = async (side: ArenaTeamSide, index: number, fighter: ArenaSlotFighter) => {
  if (isOpponent(side)) props.match.clearCreature(creatureKeyOf(fighter.id))
  else if (fighter.is_robot) props.match.clearBot('B')
  else {
    const slot = teams.value.find((team) => team.side === side)?.slots[index]
    if (slot) props.match.clearFighter(slot)
  }
  await nextTick()
  document.getElementById(slotId(side, index))?.focus()
}
const imageFor = (fighter: ArenaSlotFighter) =>
  fighter.is_creature || fighter.is_robot
    ? getStaticImageUrl(getCreatureImagePath(creatureKeyOf(fighter.id), creatureSeed(fighter.id)))
    : null
const raiderLook = (fighter: ArenaSlotFighter): RaiderLook | undefined =>
  creatureKeyOf(fighter.id) === 'raider' ? raiderLookFor(creatureSeed(fighter.id)) : undefined
const creatureRigKey = (fighter: ArenaSlotFighter) => getCreatureRigKey(creatureKeyOf(fighter.id))
const creatureClip = (fighter: ArenaSlotFighter, side: ArenaTeamSide) => {
  const key = creatureRigKey(fighter)
  if (!key) return 'idle'
  return creatureCombatClip(key, props.activeAction, props.combatPhase, fighter.id, {
    dead: fighter.health <= 0,
    seed: creatureSeed(fighter.id),
    facing: side === 'A' ? 'right' : 'left',
    idle: fighter.is_robot ? creatureRoutineClip(key, 'working') : undefined,
  })
}
const raiderClip = (fighter: ArenaSlotFighter) => {
  const look = raiderLook(fighter)
  return look
    ? raiderCombatClip(
        props.activeAction,
        props.combatPhase,
        fighter.id,
        RAIDER_WEAPONS[look.variant]
      )
    : undefined
}
const actionFor = (fighter: ArenaSlotFighter) =>
  fighter.active_skill
    ? {
        name: fighter.active_skill.name,
        icon: fighter.active_skill.icon,
        charge: fighter.active_skill.charge,
        queued: fighter.active_skill.queued,
        pending: false,
        enabled: false,
      }
    : null
const pickerOptions = computed(() =>
  props.match.openPicker
    ? props.match
        .pickerOptions(props.match.openPicker)
        .filter((entry) => entry.name.toLowerCase().includes(search.value.toLowerCase().trim()))
    : []
)
const selectDweller = (entry: ArenaRosterEntry) => {
  if (props.match.openPicker) props.match.selectFighter(props.match.openPicker, entry)
  void closePickers()
}
const transferNames = computed(() =>
  props.match.candidates
    .filter(({ id }) => props.match.newcomers.includes(id))
    .map(({ name }) => name)
    .join(', ')
)
const assignmentLabel = (entry: ArenaRosterEntry) =>
  props.match.assignedIds.has(entry.id)
    ? 'In Arena'
    : entry.room_name
      ? `${entry.room_name} → Arena`
      : 'Available · joins Arena'
const selectOpponent = (creature: ArenaCreature) => {
  props.match.selectCreature(creature)
  void closePickers()
}
const emptySilhouetteUrl = getStaticImageUrl(
  '/static/dweller_images/base/FOS_Dw_Default_Human_Male.webp'
)
const fighterName = (id: string) =>
  props.match.teamFighters.find((fighter) => fighter.id === id)?.name
const lastImpact = shallowRef<PlayingCombatAction>()
watchEffect(() => {
  if (!props.match.isFighting || props.match.countdown) lastImpact.value = undefined
  else if (props.combatPhase === 'impact' && props.activeAction)
    lastImpact.value = props.activeAction
})
// Area attacks store a separate journal message for each hit. Keep both amounts visible.
const areaHit = computed(() => {
  const action = lastImpact.value?.action
  if (!state.value || props.combatPhase === 'prepare' || !action || action.targets.length < 2)
    return null
  // Match the mirrored Team B meters without mutating the event used by playback.
  const { team_a, team_b } = state.value
  const order = [...team_a, ...[...team_b].reverse()].map(({ id }) => id)
  const targets = [...action.targets].sort(
    (a, b) => order.indexOf(a.target_id) - order.indexOf(b.target_id)
  )
  return { ...action, targets }
})
const feedback = computed(() => {
  if (props.match.countdown) return 'Get ready'
  const action = props.combatPhase === 'prepare' ? props.activeAction?.action : areaHit.value
  if (action)
    return [action.skill || 'Attacking', fighterName(action.actor_id)].filter(Boolean).join(' · ')
  return (
    lastImpact.value?.message ||
    props.skillBurst?.message ||
    'Tap a ready skill to queue it for the next team turn.'
  )
})
const modeLabel = computed(
  () =>
    props.match.modeOptions.find((option) => option.value === props.match.mode)?.label ?? 'Arena'
)
</script>

<template>
  <div class="arena-preview-shell contents">
    <ArenaRing
      v-if="state && (match.isFighting || showingResult)"
      fixed-controls
      viewable
      :state="state"
      :appearances="appearances"
      :scene-image-url="sceneImageUrl"
      :skill-enabled="skillsEnabled && match.countdown === 0"
      :status-label="attackingTeam ? `TEAM ${attackingTeam} · ATTACK` : undefined"
      :pending-skills="pendingSkills"
      :attacking-team="attackingTeam"
      :attacking-fighter-id="attackingFighterId"
      :damage-numbers="damageNumbers"
      :active-action="activeAction"
      :combat-phase="combatPhase"
      @skill="emit('skill', $event)"
      @view-dweller="emit('viewDweller', $event)"
    />
    <section
      v-else
      class="arena-preview relative isolate w-full min-w-0 overflow-hidden rounded-lg border border-theme-primary/30 bg-surface-sunken"
      aria-label="Arena preview"
    >
      <img
        v-if="scene"
        :src="scene"
        alt=""
        class="absolute inset-0 size-full object-cover"
        @error="imageFailed"
      />
      <div
        class="pointer-events-none absolute inset-0 bg-linear-to-t from-black/70 via-transparent to-black/30"
      />
      <div
        class="absolute inset-x-4 top-3 flex justify-between text-xs font-semibold text-theme-primary"
      >
        <span>TEAM A</span
        ><span>{{
          match.mode === 'training' ? 'BOTS' : match.mode === 'hunt' ? 'CREATURES' : 'TEAM B'
        }}</span>
      </div>
      <div
        class="absolute inset-x-3 bottom-4 grid grid-cols-2 items-end gap-6 sm:inset-x-8 sm:bottom-6 sm:gap-12"
      >
        <div
          v-for="team in teams"
          :key="team.side"
          class="flex min-w-0 items-end justify-around gap-2"
          :class="{ 'flex-row-reverse': team.side === 'B' }"
        >
          <div
            v-for="(fighter, index) in team.fighters"
            :key="`${team.side}:${index}`"
            class="flex min-w-0 max-w-28 flex-1 flex-col items-center gap-1"
          >
            <template v-if="fighter">
              <CombatantMeters
                :class="getCreatureHoverClass(creatureKeyOf(fighter.id))"
                :name="fighter.name"
                :health="fighter.health"
                :max-health="fighter.max_health"
                :tone="team.side === 'A' ? 'success' : 'danger'"
                :action="actionFor(fighter)"
              />
              <Button
                variant="ghost"
                type="button"
                class="actor-ground-shadow relative flex h-32 w-full shrink-0 items-end justify-center rounded p-0 hover:bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-theme-primary sm:h-(--fighter-height)"
                :class="isPerson(fighter) ? `arena-body--${bodySizeFor(fighter)}` : undefined"
                :disabled="!isPerson(fighter) && !match.canChangeFighters"
                :id="slotId(team.side, index)"
                :aria-label="
                  isPerson(fighter) ? `Open ${fighter.name}` : slotLabel(team.side, index)
                "
                @click="
                  isPerson(fighter)
                    ? emit('viewDweller', fighter.id)
                    : activateSlot(team.side, index)
                "
              >
                <VaultActor
                  v-if="raiderLook(fighter)"
                  :model="raiderLook(fighter)"
                  :clip="raiderClip(fighter)"
                  :facing="team.side === 'B' ? 'left' : 'right'"
                  :label="fighter.name"
                  variant="fill"
                >
                  <img
                    v-if="imageFor(fighter)"
                    :src="imageFor(fighter) ?? undefined"
                    :alt="fighter.name"
                    class="size-full object-contain drop-shadow-lg"
                    :class="[
                      getCreatureHoverClass(creatureKeyOf(fighter.id)),
                      { '-scale-x-100': team.side === 'A' },
                    ]"
                  />
                  <Icon
                    v-else
                    icon="lucide:paw-print"
                    class="size-12 text-theme-primary"
                    :class="{ '-scale-x-100': team.side === 'A' }"
                  />
                </VaultActor>
                <VaultActor
                  v-else-if="creatureRigKey(fighter)"
                  :model="creatureRigKey(fighter)"
                  :clip="creatureClip(fighter, team.side)"
                  :facing="team.side === 'B' && fighter.is_robot ? 'right' : 'left'"
                  :label="fighter.name"
                  variant="fill"
                >
                  <img
                    v-if="imageFor(fighter)"
                    :src="imageFor(fighter) ?? undefined"
                    :alt="fighter.name"
                    class="size-full object-contain drop-shadow-lg"
                    :class="[
                      getCreatureHoverClass(creatureKeyOf(fighter.id)),
                      { '-scale-x-100': team.side === 'B' && fighter.is_robot },
                    ]"
                  />
                  <Icon v-else icon="lucide:paw-print" class="size-12 text-theme-primary" />
                </VaultActor>
                <img
                  v-else-if="imageFor(fighter)"
                  :src="imageFor(fighter) ?? undefined"
                  :alt="fighter.name"
                  class="size-full object-contain drop-shadow-lg"
                  :class="[
                    getCreatureHoverClass(creatureKeyOf(fighter.id)),
                    { '-scale-x-100': team.side === 'B' && fighter.is_robot },
                  ]"
                />
                <VaultActor
                  v-else-if="isPerson(fighter)"
                  :model="arenaRigModel(fighter, appearances?.get(fighter.id))"
                  :appearance="appearances?.get(fighter.id)"
                  :portrait-url="fighter.thumbnail_url ?? fighter.image_url"
                  :outfit="fighter.outfit_name"
                  :weapon="arenaWeapon(fighter)"
                  :clip="
                    combatActorClip(
                      activeAction,
                      combatPhase,
                      fighter.id,
                      false,
                      arenaWeapon(fighter)
                    )
                  "
                  :facing="team.side === 'B' ? 'left' : 'right'"
                  :label="fighter.name"
                  variant="arena"
                >
                  <div class="size-full" :class="{ '-scale-x-100': team.side === 'B' }">
                    <DwellerPortrait
                      :image-url="fighter.image_url"
                      :thumbnail-url="fighter.thumbnail_url"
                      :alt="fighter.name"
                      :zoom="false"
                      image-class="size-full object-contain drop-shadow-lg"
                      ><template #fallback
                        ><span
                          class="arena-dweller-silhouette text-theme-primary/70"
                          :style="{
                            '--dweller-silhouette': emptySilhouetteUrl
                              ? `url('${emptySilhouetteUrl}')`
                              : 'none',
                          }" /></template
                    ></DwellerPortrait>
                  </div>
                </VaultActor>
                <Icon icon="lucide:paw-print" v-else class="size-12 text-theme-primary" />
                <CombatPet
                  v-if="fighter.pet && isPerson(fighter)"
                  arena
                  :pet="fighter.pet"
                  :owner-name="fighter.name"
                  :facing="team.side === 'B' ? 'left' : 'right'"
                />
              </Button>
              <div
                v-if="match.canChangeFighters"
                role="group"
                :aria-label="`Controls for ${fighter.name}`"
                class="flex h-8 items-center justify-center gap-1"
              >
                <Button
                  size="icon-sm"
                  class="size-7 sm:size-8"
                  variant="ghost"
                  :aria-label="`Change ${fighter.name}`"
                  :title="`Change ${fighter.name}`"
                  @click="activateSlot(team.side, index)"
                  ><Icon icon="lucide:arrow-left-right" class="size-3.5"
                /></Button>
                <Button
                  size="icon-sm"
                  class="size-7 sm:size-8"
                  variant="ghost"
                  :aria-label="`Remove ${fighter.name} from fight`"
                  :title="`Remove ${fighter.name} from fight`"
                  @click="clearSlot(team.side, index, fighter)"
                  ><Icon icon="lucide:x" class="size-3.5"
                /></Button>
              </div>
            </template>
            <Button
              variant="ghost"
              v-else
              type="button"
              class="arena-empty-slot flex h-auto w-full flex-col whitespace-normal p-0 items-center justify-end gap-1 rounded-md border border-dashed border-theme-primary/20 text-theme-primary/40 transition-colors hover:border-theme-primary hover:bg-theme-primary/5 hover:text-theme-primary focus-visible:text-theme-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-theme-primary disabled:pointer-events-none disabled:opacity-40"
              :disabled="!match.canChangeFighters"
              :id="slotId(team.side, index)"
              :aria-label="slotLabel(team.side, index)"
              @click="activateSlot(team.side, index)"
            >
              <span
                class="relative flex h-32 w-full items-center justify-center sm:h-(--fighter-height)"
                ><Icon
                  icon="lucide:bot"
                  v-if="isOpponent(team.side) && match.mode === 'training'"
                  class="size-12" /><Icon
                  icon="lucide:paw-print"
                  v-else-if="isOpponent(team.side)"
                  class="size-12" /><span
                  v-else
                  class="arena-dweller-silhouette"
                  :class="{ '-scale-x-100': team.side === 'B' }"
                  :style="{
                    '--dweller-silhouette': emptySilhouetteUrl
                      ? `url('${emptySilhouetteUrl}')`
                      : 'none',
                  }" /><Icon icon="lucide:plus" class="absolute bottom-1 right-1 size-4"
              /></span>
              <span class="pb-2 text-[9px] font-semibold">{{
                isOpponent(team.side)
                  ? match.mode === 'training'
                    ? 'Add bot'
                    : 'Add creature'
                  : 'Add dweller'
              }}</span>
            </Button>
          </div>
        </div>
      </div>
    </section>
    <RoomTabs v-model="tab" :tabs="tabs">
      <template #work>
        <nav
          v-if="state && !match.isFighting && !showingResult && !picking"
          aria-label="Match mode"
          class="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          <Button
            variant="ghost"
            v-for="option in match.modeOptions"
            :key="option.value"
            type="button"
            class="h-auto min-w-0 flex-col items-start gap-1 whitespace-normal rounded-md border p-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-theme-primary"
            :class="
              match.mode === option.value
                ? 'border-theme-primary bg-theme-primary/10 text-theme-primary'
                : 'border-theme-primary/20 text-muted-foreground hover:border-theme-primary hover:text-theme-primary'
            "
            :disabled="!match.canChangeFighters || !match.modeUnlocked(option.value)"
            :aria-pressed="match.mode === option.value"
            @click="match.selectMode(option.value)"
          >
            <span class="text-xs font-semibold">{{ option.label }}</span
            ><span class="text-[10px] leading-snug">{{
              match.modeUnlocked(option.value)
                ? option.description
                : `Unlocks at Tier ${option.tier}`
            }}</span>
          </Button>
        </nav>
        <div
          v-if="showingResult"
          class="result-banner flex flex-col items-center gap-2 text-center"
        >
          <p role="status" class="text-sm font-bold text-theme-primary">
            {{ match.winnerName ? `${match.winnerName} wins!` : 'Match complete' }}
          </p>
          <p v-if="match.matchReward" class="max-w-md text-xs text-muted-foreground">
            {{ match.matchReward }}
          </p>
          <div class="flex flex-wrap justify-center gap-2">
            <Button
              v-if="match.injuredFighters.length"
              variant="secondary"
              :disabled="match.isHealing"
              @click="match.healInjured()"
              >Heal injured ({{ match.injuredFighters.length }})</Button
            ><Button variant="outline" @click="match.setStage('fighters')">Change fighters</Button>
          </div>
        </div>
        <section
          v-if="match.openPicker"
          ref="fighterPicker"
          class="rounded-lg border border-theme-primary/30 bg-surface-sunken px-3 pb-3"
          aria-label="Choose fighter"
          @keydown.esc.prevent.stop="closePickers()"
        >
          <div
            class="sticky top-0 z-10 flex items-center justify-between gap-2 bg-surface-sunken py-2"
          >
            <label class="flex flex-1 flex-col gap-1 text-xs text-muted-foreground"
              >Team {{ match.slotKeysA.includes(match.openPicker) ? 'A' : 'B' }} · Choose a
              dweller<Input
                v-model="search"
                type="search"
                placeholder="Search dwellers…"
                class="h-9 rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" /></label
            ><Button
              size="icon-sm"
              variant="ghost"
              aria-label="Close fighter picker"
              @click="closePickers()"
              ><Icon icon="lucide:x"
            /></Button>
          </div>
          <div class="grid gap-1 sm:grid-cols-2">
            <Button
              variant="ghost"
              v-for="entry in pickerOptions"
              :key="entry.id"
              type="button"
              class="picker-option flex h-auto justify-start whitespace-normal items-center gap-2 rounded border border-transparent p-2 text-left transition-colors hover:border-theme-primary/40 hover:bg-theme-primary/10 focus-visible:outline-2 focus-visible:outline-theme-primary"
              @click="selectDweller(entry)"
            >
              <DwellerPortrait
                :image-url="entry.image_url"
                :thumbnail-url="entry.thumbnail_url"
                :alt="entry.name"
                prefer-thumbnail
                image-class="size-9 shrink-0 rounded object-cover"
                fallback-class="size-9 shrink-0 text-theme-primary"
              /><span class="flex min-w-0 flex-col"
                ><span class="truncate text-xs">{{ entry.name }}</span
                ><span class="text-[10px] text-muted-foreground"
                  >Lv {{ entry.level }} · {{ entry.health }} / {{ entry.max_health }} HP{{
                    entry.active_skill ? ` · ${entry.active_skill.name}` : ''
                  }}</span
                ><span class="text-[10px] text-theme-primary/80">{{
                  assignmentLabel(entry)
                }}</span></span
              >
            </Button>
          </div>
          <p v-if="!pickerOptions.length" class="py-2 text-xs text-muted-foreground">
            No available adult dwellers match this selection.
          </p>
        </section>
        <section
          v-if="match.creaturePickerOpen"
          ref="opponentPicker"
          @keydown.esc.prevent.stop="closePickers()"
          class="rounded-lg border border-theme-primary/30 bg-surface-sunken px-3 pb-3"
          :aria-label="match.mode === 'training' ? 'Choose bot' : 'Choose creature'"
        >
          <div
            class="sticky top-0 z-10 flex items-center justify-between bg-surface-sunken py-2 text-xs text-theme-primary"
          >
            <span>{{
              match.mode === 'training' ? 'Choose a training bot' : 'Choose a creature'
            }}</span
            ><Button
              size="icon-sm"
              variant="ghost"
              aria-label="Close creature picker"
              @click="closePickers()"
              ><Icon icon="lucide:x"
            /></Button>
          </div>
          <div class="grid gap-1 sm:grid-cols-2">
            <Button
              variant="ghost"
              v-for="creature in match.creaturePickerOptions"
              :key="creature.key"
              type="button"
              class="picker-option flex h-auto justify-start whitespace-normal items-center gap-2 rounded border border-transparent p-2 text-left hover:border-theme-primary/40 hover:bg-theme-primary/10 focus-visible:outline-2 focus-visible:outline-theme-primary"
              @click="selectOpponent(creature)"
            >
              <img
                v-if="getCreatureImagePath(creature.key)"
                :src="getStaticImageUrl(getCreatureImagePath(creature.key)) ?? undefined"
                alt=""
                class="size-9 shrink-0 object-contain"
                :class="{ '-scale-x-100': creature.is_robot }"
              /><span class="flex flex-col text-xs"
                ><span>{{ creature.name }}</span
                ><span class="text-[10px] text-muted-foreground"
                  >POW {{ Math.round(creature.power) }} · {{ creature.max_hp }} HP</span
                ></span
              >
            </Button>
          </div>
          <p v-if="!match.creaturePickerOptions.length" class="py-2 text-xs text-muted-foreground">
            No opponents available.
          </p>
        </section>
        <div
          v-if="state && !match.isFighting && match.stage === 'fighters' && !picking"
          class="flex flex-col gap-3 rounded-lg border border-theme-primary/20 bg-surface-sunken p-3"
        >
          <div
            v-if="match.mode === 'hunt' && match.huntPresets.length"
            class="flex flex-wrap gap-2"
            aria-label="Hunt preset"
          >
            <Button
              v-for="preset in match.huntPresets"
              :key="preset.name"
              size="xs"
              variant="outline"
              :aria-pressed="match.selectedHuntPreset === preset.name"
              @click="match.selectHuntPreset(preset.name)"
              >{{ preset.name }}</Button
            >
          </div>
          <div>
            <div role="status" class="text-xs text-muted-foreground wrap-anywhere">
              <span v-if="!match.canStart" class="block">{{ match.needsLabel }}</span>
              <details v-if="transferNames && !match.overCapacity" class="text-warning">
                <summary class="cursor-pointer py-1">
                  {{ match.newcomers.length }}
                  {{ match.newcomers.length === 1 ? 'dweller' : 'dwellers' }} will move to the Arena
                  on start
                </summary>
                {{ transferNames }}
              </details>
              <span v-else-if="match.canStart">{{ modeLabel }} · Teams ready</span>
            </div>
          </div>
        </div>
        <div v-if="match.isFighting">
          <div
            role="status"
            class="flex min-h-12 min-w-0 items-center gap-2 text-xs"
            :class="{ 'text-warning': skillBurst }"
          >
            <CombatSkillIcon v-if="skillBurst" :icon="skillBurst.icon" class="size-5" />
            <details v-if="areaHit" :key="lastImpact?.id" class="group min-w-0">
              <summary class="cursor-pointer">
                <span
                  class="inline-block max-w-[calc(100%-1.25rem)] truncate align-top group-open:whitespace-normal"
                  >{{ feedback }}</span
                >
                <span v-for="hit in areaHit.targets" :key="hit.target_id" class="flex gap-1">
                  <span class="truncate group-open:whitespace-normal">{{
                    fighterName(hit.target_id) ?? 'Opponent'
                  }}</span>
                  <span class="shrink-0 tabular-nums"> −{{ hit.damage }}</span>
                </span>
              </summary>
            </details>
            <span v-else class="max-h-[3lh] overflow-y-auto wrap-anywhere">{{ feedback }}</span>
          </div>
        </div>
        <slot />
      </template>
      <template #journal><slot name="journal" /></template>
    </RoomTabs>
  </div>
</template>

<style scoped>
.arena-preview {
  --fighter-height: 11rem;
}
@media (max-height: 800px) {
  .arena-preview {
    --fighter-height: 9rem;
  }
}
.arena-preview-shell > :deep(.room-tabs) {
  min-height: 10rem;
}
/* Tall enough for two dwellers with their meters, and no taller than the tabs need. */
.arena-preview-shell > :deep(:is(.arena-preview, .arena-ring)) {
  flex-shrink: 0;
  min-height: 280px;
  max-height: 40dvh;
  aspect-ratio: 2 / 1;
}
.arena-dweller-silhouette {
  display: block;
  width: 100%;
  height: 8rem;
  background-color: currentColor;
  mask-image: var(--dweller-silhouette);
  mask-repeat: no-repeat;
  mask-position: center bottom;
  mask-size: contain;
  mask-mode: alpha;
}
.arena-body--large {
  height: 9.5rem;
}
.arena-body--small {
  height: 6.5rem;
}
@media (min-width: 640px) {
  .arena-dweller-silhouette {
    height: var(--fighter-height);
  }
  .arena-body--large {
    height: calc(var(--fighter-height) * 1.18);
  }
  .arena-body--small {
    height: calc(var(--fighter-height) * 0.82);
  }
}
</style>
