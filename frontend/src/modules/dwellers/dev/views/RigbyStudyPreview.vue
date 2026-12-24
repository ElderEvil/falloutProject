<script setup lang="ts">
import { hairChoices } from '@fallout/rigby2d/hair'
import { computed, ref, watch } from 'vue'
import { useDocumentVisibility, usePreferredReducedMotion, useRafFn } from '@vueuse/core'
import { Button } from '@/core/components/ui/button'
import { Switch } from '@/core/components/ui/switch'
import { Slider } from '@/core/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/core/components/ui/toggle-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core/components/ui/select'
import { Icon } from '@iconify/vue/offline'
import { writeSkeletonJson } from '@fallout/rigby2d'
import RigbyStudyStage from '../components/RigbyStudyStage.vue'
import {
  ASSEMBLED,
  adornments,
  tattooAreas,
  ASSEMBLED_IDS,
  bakeActiveSkinAttachments,
  ATLAS_TEXT,
  PET_ATLAS,
  ATLAS_IMAGES,
  bodySex,
  createStudySkeleton,
  hairStyleChoices,
  headwearChoices,
  isAssembledBody,
  type StudyLook,
  type ModularBody,
  type StudyClip,
  type StudyWeapon,
} from '@fallout/rigby2d/dwellers'

import { firearms, isStudyWeapon } from '@fallout/rigby2d/weapons'
import {
  coats,
  petClipKey,
  petRig,
  petAttacks,
  petIdles,
  petMotion,
  PET_SPECIES,
  speciesLabels,
  type PetSpecies,
  type PetLook,
} from '@fallout/rigby2d/pets'
import { isRaceBody, RACE_DONORS, RACE_IDS, RACES } from '@fallout/rigby2d/races'
import { cast } from '@fallout/rigby2d/cast'
import {
  challengeClips,
  controllerState,
  flavorClips,
  isSourceClip,
  meleeAttacks,
  specialistFamilies,
  type SpecialistFamily,
  reactions,
  standardClips,
  stateClips,
  weaponKicks,
  workClips,
  equipmentClip,
  sourceDuration,
  type SourceEvent,
} from '@fallout/rigby2d/motion'

const iconAttrs: Record<string, string> = { 'data-icon': 'inline-start' }
const params = new URLSearchParams(location.search)
const requested = params.get('dweller') ?? ''
const requestedPet = params.get('pet') ?? requested
const speciesAliases: Record<string, PetSpecies> = {
  parrot: 'macaw',
  drone: 'drone',
  floatingdrone: 'drone',
  deathclaw: 'mini-deathclaw',
}
const requestedSpecies =
  PET_SPECIES.find((name) => name === requestedPet) ?? speciesAliases[requestedPet]
const species = ref<PetSpecies>(requestedSpecies ?? 'cat')
const petsMode = ref(Boolean(requestedSpecies))
const coat = ref(0)
const idle = ref('Stand')
const attack = ref('Fight_Attack')
const idleOptions = computed(() => petIdles(species.value))
const attackOptions = computed(() => petAttacks(species.value))
const pet = computed<PetLook | undefined>(() =>
  petsMode.value ? { species: species.value, coat: coat.value } : undefined
)
const roster: { id: ModularBody; name: string }[] = [
  ...ASSEMBLED_IDS.map((id) => ({ id, name: ASSEMBLED.characters[id].name })),
  ...RACE_IDS.map((id) => ({ id, name: RACES[id].name })),
  { id: 'snip-snip', name: 'Snip Snip' },
]
roster.sort((a, b) => a.name.localeCompare(b.name))

// Legacy card numbers refer to the atlas order, independent of picker sorting.
const card = /^card-(\d+)$/.exec(requested)
const alias = card
  ? cast[Number(card[1])]?.name.toLowerCase().replaceAll(' ', '-')
  : requested === 'legendary' || !requested
    ? params.get('cast')
    : requested
const dweller = alias === 'butch' ? 'butch-modular' : alias === 'lucy' ? 'lucy-maclean' : alias
const rosterId = (value: unknown) => roster.find((member) => member.id === value)?.id
const character = ref<ModularBody>(rosterId(dweller) ?? 'piper')
function selectCharacter(value: unknown) {
  const id = rosterId(value)
  if (id) character.value = id
}
const index = computed(() => roster.findIndex((member) => member.id === character.value))
function stepCharacter(delta: number) {
  character.value = roster[(index.value + delta + roster.length) % roster.length]!.id
}
const robot = computed(() => character.value === 'snip-snip')
const tools = ref({ left: true, saw: true })
const assembledMeta = computed(() => {
  if (isRaceBody(character.value)) return { ...RACES[character.value], expression: 'normal' }
  return isAssembledBody(character.value) ? ASSEMBLED.characters[character.value] : undefined
})
const weapon = ref<StudyWeapon>('none')
const tool = ref('none')
const toolChoices = {
  none: 'None',
  ...Object.fromEntries(Object.entries(ASSEMBLED.tools).map(([key, item]) => [key, item.label])),
}
const specialist = ref<SpecialistFamily | ''>('')
const requestedClip = params.get('clip') ?? ''
const initialClip: StudyClip = isSourceClip(requestedClip)
  ? requestedClip
  : robot.value || ['butch-modular', 'amata', 'lucy-maclean'].includes(character.value)
    ? 'walk'
    : 'idle'
const clip = ref<StudyClip>(initialClip)
function selectMotion(value: unknown) {
  if (typeof value === 'string' && isSourceClip(value)) clip.value = value
}
const attackSelected = computed(
  () => clip.value.startsWith('attack') || clip.value.startsWith('kick')
)
const reactionSelected = computed(() => reactions.some((reaction) => reaction === clip.value))
const toggleClip = computed(() => {
  if (attackSelected.value) return 'attack'
  if (reactionSelected.value) return 'hit'
  if (workClips.includes(clip.value)) return 'work'
  if (challengeClips.includes(clip.value)) return 'challengeIdle'
  return clip.value
})
const motionTriggerClass = 'h-auto min-h-9 max-w-full whitespace-normal wrap-anywhere text-left'
const motionGroup = computed(() => {
  if (toggleClip.value === 'work') return { label: 'Work motion', clips: workClips }
  if (toggleClip.value === 'challengeIdle')
    return { label: 'Challenge motion', clips: challengeClips }
  if (reactionSelected.value) return { label: 'Reaction', clips: reactions }
  return undefined
})
const flavorSelected = computed(() => flavorClips.some((option) => option === clip.value))
const petClip = computed(() => {
  if (!pet.value) return undefined
  const key =
    clip.value === 'attack'
      ? attack.value
      : clip.value === 'walk'
        ? 'Walk'
        : clip.value === 'run'
          ? 'Run'
          : idle.value
  return petClipKey(pet.value.species, key)
})
const motion = computed(() =>
  pet.value && petClip.value ? petMotion(pet.value, petClip.value) : undefined
)
watch(petsMode, (active) => {
  if (active && !['idle', 'walk', 'run', 'attack'].includes(clip.value)) clip.value = 'idle'
  status.value = ''
})
watch([idle, attack], resetPlayback)
watch([species, coat], () => {
  status.value = ''
})
watch(species, () => {
  coat.value = 0
  if (!idleOptions.value.includes(idle.value)) idle.value = 'Stand'
  if (!attackOptions.value.includes(attack.value)) attack.value = 'Fight_Attack'
})
const closeUp = ref(params.get('view') === 'close')
const travel = ref(character.value === 'butch-modular')
type LabAppearance = StudyLook & { faceDetail: string; hairStyle: string }
function originalLook(): LabAppearance {
  return {
    expression: assembledMeta.value?.expression ?? 'smile',
    outfit: 'original',
    hair: 'none',
    hairStyle: 'none',
    earrings: 'none',
    septum: 'none',
    lip: 'none',
    tattoo: 'none',
    faceDetail: 'none',
    headwear: assembledMeta.value?.helmet ? 'original' : 'none',
  }
}
const appearance = ref<LabAppearance>(originalLook())
const originalStride = ref(false)
const look = computed(() =>
  assembledMeta.value
    ? {
        ...appearance.value,
        hairStyle: appearance.value.hairStyle === 'none' ? undefined : appearance.value.hairStyle,
        faceDetails: appearance.value.faceDetail === 'none' ? [] : [appearance.value.faceDetail],
        originalStride: originalStride.value,
        tool: tool.value,
      }
    : undefined
)
const outfitChoices = computed(() => {
  const available: Record<string, string> = {}
  const wearer = isRaceBody(character.value)
    ? RACE_DONORS[RACES[character.value].sex]
    : character.value
  for (const [outfit, label] of Object.entries(ASSEMBLED.outfits)) {
    if (Object.hasOwn(ASSEMBLED.wardrobe, `${wearer}-${outfit}`)) available[outfit] = label
  }
  return { original: 'Original outfit', ...available }
})
const controls = computed(
  () =>
    [
      { key: 'expression', label: 'Expression', choices: ASSEMBLED.expressions },
      {
        key: 'outfit',
        label: 'Outfit',
        choices: outfitChoices.value,
      },
      {
        key: 'headwear',
        label: 'Headwear',
        choices: {
          ...(assembledMeta.value?.helmet ? { original: 'Original headwear' } : {}),
          none: 'No headwear',
          ...headwearChoices(character.value),
        },
      },
      {
        key: 'hair',
        label: 'Hair',
        choices: hairChoices(assembledMeta.value?.sex),
      },
      {
        key: 'hairStyle',
        label: 'Hair style',
        choices: { none: 'Original hair', ...hairStyleChoices(character.value) },
      },
      {
        key: 'faceDetail',
        label: 'Face detail',
        choices: { none: 'None', ...ASSEMBLED.faceDetails },
      },
      ...adornments,
    ] as const
)
function setAppearance(key: (typeof controls.value)[number]['key'], value: unknown) {
  if (typeof value !== 'string' || !value) return
  if (key === 'faceDetail') {
    appearance.value.faceDetail = value
    return
  }
  if (key === 'hairStyle') {
    appearance.value.hairStyle = value
    if (value !== 'none') {
      appearance.value.headwear = 'none'
      appearance.value.hair = 'none'
    }
    return
  }
  if (key === 'hair' && value !== 'none') {
    appearance.value.headwear = 'none'
    appearance.value.hairStyle = 'none'
  }
  if (key === 'headwear' && value !== 'none') {
    appearance.value.hair = 'none'
    appearance.value.hairStyle = 'none'
  }
  appearance.value[key] = value
}
for (const { key, choices } of controls.value) {
  const choice = params.get(key)
  if (choice && Object.hasOwn(choices, choice)) setAppearance(key, choice)
}
const requestedTool = params.get('tool')
if (requestedTool && Object.hasOwn(toolChoices, requestedTool)) tool.value = requestedTool
const coveredInk = computed(
  () =>
    appearance.value.tattoo !== 'none' &&
    !Object.values(tattooAreas(character.value, appearance.value.outfit)).some(Boolean)
)
watch(
  robot,
  (active) => {
    if (active && !standardClips.includes(clip.value)) {
      clip.value = standardClips.includes(toggleClip.value) ? toggleClip.value : 'idle'
    }
  },
  { immediate: true }
)
watch(character, () => {
  tools.value = { left: true, saw: true }
  appearance.value = originalLook()
  tool.value = 'none'
  if (robot.value) {
    weapon.value = 'none'
    specialist.value = ''
  }
  travel.value = character.value === 'butch-modular'
  status.value = ''
})
const sourceSex = computed(() => bodySex(character.value))
const activeSourceClip = computed(() => equipmentClip(clip.value, weapon.value, specialist.value))
const activeState = computed(() => controllerState(sourceSex.value, activeSourceClip.value))
const activeEvents = computed<SourceEvent[]>(() => activeState.value?.events ?? [])
const eventLabel = (event: SourceEvent) => event.objectRef ?? event.stringParam ?? event.function
const duration = computed(() =>
  motion.value ? motion.value.frames / 30 : sourceDuration(sourceSex.value, activeSourceClip.value)
)
const mode = ref<'single' | 'crowd'>('single')
const phase = ref(0)
const stepCycle = ref(1)
const speed = ref(1)
const mirrored = ref(false)
const bones = ref(false)
const playing = ref(false)
const loaded = ref(false)
const reload = ref(0)
const status = ref('')
const metrics = ref({ milliseconds: 0, actors: 1, drawCalls: 0 })
const visibility = useDocumentVisibility()
const reducedMotion = usePreferredReducedMotion()
const { pause, resume } = useRafFn(
  ({ delta }) => {
    const next = phase.value + (Math.min(delta, 100) * speed.value) / (1000 * duration.value)
    if (next >= 1 && clip.value.startsWith('dead')) {
      phase.value = 1
      playing.value = false
      return
    }
    if (next >= 1) stepCycle.value = (stepCycle.value + 1) % 8
    phase.value = next % 1
  },
  { immediate: false }
)
watch([playing, loaded, visibility], ([active, ready, visible]) =>
  active && ready && visible === 'visible' ? resume() : pause()
)
watch(reducedMotion, () => {
  playing.value = false
})
watch([clip, character, travel, mode], () => {
  stepCycle.value = 1
})
watch(clip, () => {
  phase.value = 0
})

function togglePlayback() {
  if (phase.value === 1) resetPlayback()
  playing.value = !playing.value
}

function resetPlayback() {
  phase.value = 0
  stepCycle.value = 1
}

function onReady() {
  loaded.value = true
  playing.value = reducedMotion.value !== 'reduce'
}
function seek(values: number[] | undefined) {
  playing.value = false
  phase.value = Math.min(0.999, (values?.[0] ?? 0) / 100)
}
function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function exportRig() {
  const skeleton = pet.value
    ? petRig(pet.value)
    : createStudySkeleton(character.value, false, look.value, tools.value)
  if (!pet.value && !robot.value) {
    skeleton.slots.find((slot) => slot.name === 'weapon')!.attachment =
      weapon.value === 'none' ? null : weapon.value
    bakeActiveSkinAttachments(skeleton)
  }
  download(
    pet.value ? `pet-${species.value}.json` : `dweller-quarter-${character.value}.json`,
    JSON.stringify(writeSkeletonJson(skeleton).json, null, 2),
    'application/json'
  )
  status.value = pet.value
    ? 'Rig exported. Export Atlas and place pets.webp beside it.'
    : robot.value
      ? 'Rig exported. Export Atlas and place cast.webp beside it.'
      : 'Rig exported. Export Atlas and place characters.webp, both outfit WebPs, faces.webp, face-details.webp, hair-styles.webp, raider-hair.webp, adornments.svg, weapons.png, tools.webp and outfit-masks.webp beside it.'
}
function reloadRig() {
  reload.value++
  status.value =
    'Rig serialized and reloaded through Rigby2D. Equipment and playback phase preserved.'
}
</script>

<template>
  <section class="flex flex-col gap-4 text-theme-primary" aria-label="Dweller controls">
    <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
      <section
        class="min-w-0 overflow-hidden rounded-lg border border-theme-glow bg-surface lg:sticky lg:top-20"
        aria-label="Animation stage"
      >
        <div
          class="flex flex-wrap items-center justify-between gap-3 border-b border-theme-glow px-4 py-3"
        >
          <ToggleGroup
            type="single"
            :model-value="mode"
            variant="outline"
            size="sm"
            @update:model-value="
              (v) => {
                if (v) mode = v as typeof mode
              }
            "
          >
            <ToggleGroupItem value="single">Single</ToggleGroupItem>
            <ToggleGroupItem value="crowd">Crowd ×36</ToggleGroupItem>
          </ToggleGroup>
          <div class="flex flex-wrap gap-2">
            <Button
              v-if="!pet && !robot && mode === 'single'"
              variant="outline"
              size="sm"
              :aria-pressed="closeUp"
              @click="closeUp = !closeUp"
              >Close-up</Button
            >
            <Button
              v-if="!pet && character === 'butch-modular' && clip === 'walk' && mode === 'single'"
              variant="outline"
              size="sm"
              :aria-pressed="travel"
              @click="travel = !travel"
              >Travel</Button
            >
            <Button variant="outline" size="sm" :aria-pressed="bones" @click="bones = !bones"
              ><Icon icon="mdi:bone" v-bind="iconAttrs" />Joints</Button
            >
            <Button
              variant="outline"
              size="sm"
              :aria-pressed="mirrored"
              @click="mirrored = !mirrored"
              ><Icon icon="mdi:flip-horizontal" v-bind="iconAttrs" />Mirror</Button
            >
          </div>
        </div>
        <RigbyStudyStage
          :pet="pet"
          :pet-clip="petClip"
          :body="character"
          :tools="robot ? tools : undefined"
          :weapon="weapon"
          :look="look"
          :clip="activeSourceClip"
          :phase="phase"
          :cycle="
            !pet && travel && character === 'butch-modular' && clip === 'walk' && mode === 'single'
              ? stepCycle
              : undefined
          "
          :mode="mode"
          :close-up="closeUp"
          :bones="bones"
          :mirrored="mirrored"
          :reload="reload"
          :flavor="flavorSelected"
          @ready="onReady"
          @metrics="metrics = $event"
        />
        <div
          class="flex flex-wrap items-center justify-between gap-2 border-t border-theme-glow px-4 py-2 text-[11px] text-theme-primary/60"
        >
          <span
            >{{ metrics.actors }} {{ metrics.actors === 1 ? 'actor' : 'actors' }} ·
            {{ metrics.drawCalls }} draw {{ metrics.drawCalls === 1 ? 'call' : 'calls' }}</span
          >
          <!-- @vue-ignore -->
          <span data-testid="frame-cost"
            >{{ metrics.milliseconds.toFixed(2) }} ms CPU update + submit</span
          >
          <span>GPU time excluded</span>
        </div>
        <div class="flex flex-col gap-5 border-t border-theme-glow p-4 wrap-anywhere sm:p-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <ToggleGroup
              type="single"
              class="max-w-full flex-wrap gap-1"
              :spacing="1"
              :model-value="toggleClip"
              variant="outline"
              @update:model-value="selectMotion"
            >
              <ToggleGroupItem value="idle">Idle</ToggleGroupItem
              ><ToggleGroupItem value="walk">Walk</ToggleGroupItem
              ><ToggleGroupItem value="run">Run</ToggleGroupItem
              ><ToggleGroupItem value="attack">Attack</ToggleGroupItem>
              <template v-if="!pet">
                <ToggleGroupItem value="dance">Dance</ToggleGroupItem>
                <ToggleGroupItem value="sit">Sit</ToggleGroupItem>
                <ToggleGroupItem value="work">Work</ToggleGroupItem>
                <ToggleGroupItem v-if="!robot" value="challengeIdle">Challenge</ToggleGroupItem
                ><ToggleGroupItem value="hit">Hit</ToggleGroupItem>
                <ToggleGroupItem value="talk">Talk</ToggleGroupItem></template
              >
            </ToggleGroup>
            <div
              v-if="!pet && !robot && ['idle', 'walk', 'run', 'attack'].includes(clip)"
              class="flex max-w-full flex-wrap items-center gap-2 text-sm"
            >
              Specialist motion
              <Select
                :model-value="specialist || 'auto'"
                @update:model-value="
                  (value) =>
                    (specialist = specialistFamilies.find((family) => family === value) ?? '')
                "
              >
                <SelectTrigger :class="motionTriggerClass" aria-label="Specialist motion"
                  ><SelectValue
                /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Match equipment</SelectItem>
                  <SelectItem v-for="family in specialistFamilies" :key="family" :value="family">
                    {{ family }}{{ family === 'BigGun' && clip === 'walk' ? ' (rifle walk)' : '' }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div
              v-if="!pet && !robot && attackSelected && !specialist"
              class="flex max-w-full flex-wrap items-center gap-2 text-sm"
            >
              Attack motion
              <Select :model-value="clip" @update:model-value="selectMotion">
                <SelectTrigger :class="motionTriggerClass" aria-label="Attack motion"
                  ><SelectValue
                /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="attack">Match equipment</SelectItem>
                  <SelectItem value="kick">Kick</SelectItem>
                  <SelectItem
                    v-for="motionName in [...weaponKicks, ...meleeAttacks]"
                    :key="motionName"
                    :value="motionName"
                  >
                    {{ controllerState(sourceSex, motionName)?.state }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div
              v-if="!pet && !robot && motionGroup"
              class="flex max-w-full flex-wrap items-center gap-2 text-sm"
            >
              {{ motionGroup.label }}
              <Select :model-value="clip" @update:model-value="selectMotion">
                <SelectTrigger :class="motionTriggerClass" :aria-label="motionGroup.label"
                  ><SelectValue
                /></SelectTrigger>
                <SelectContent>
                  <SelectItem
                    class="max-w-[calc(100vw-2rem)] wrap-anywhere"
                    v-for="motionName in motionGroup.clips"
                    :key="motionName"
                    :value="motionName"
                  >
                    {{ controllerState(sourceSex, motionName)?.state ?? motionName }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div v-if="!pet && !robot" class="flex max-w-full flex-wrap items-center gap-2 text-sm">
              State motion
              <Select
                :model-value="stateClips.includes(clip) ? clip : undefined"
                @update:model-value="selectMotion"
              >
                <SelectTrigger :class="motionTriggerClass" aria-label="State motion"
                  ><SelectValue placeholder="More states"
                /></SelectTrigger>
                <SelectContent>
                  <SelectItem
                    v-for="motionName in stateClips"
                    :key="motionName"
                    :value="motionName"
                  >
                    {{ controllerState(sourceSex, motionName)?.state ?? motionName }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div v-if="!pet && !robot" class="flex max-w-full flex-wrap items-center gap-2 text-sm">
              Flavor motion
              <Select
                :model-value="flavorSelected ? clip : undefined"
                @update:model-value="selectMotion"
              >
                <SelectTrigger :class="motionTriggerClass" aria-label="Flavor motion">
                  <SelectValue placeholder="Mysterious / Nuka" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem
                    v-for="motionName in flavorClips"
                    :key="motionName"
                    :value="motionName"
                  >
                    {{ motionName }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <label
              v-if="!pet && assembledMeta && (clip === 'walk' || clip === 'run')"
              class="flex items-center gap-2 text-sm"
            >
              <Switch v-model:checked="originalStride" aria-label="Original APK stride" />
              Original APK stride
            </label>
            <div class="flex items-center gap-2">
              <Button
                :disabled="!loaded"
                :aria-label="playing ? 'Pause animation' : 'Play animation'"
                @click="togglePlayback"
                ><Icon v-if="playing" icon="mdi:pause" v-bind="iconAttrs" /><Icon
                  v-else
                  icon="mdi:play"
                  v-bind="iconAttrs"
                />{{ playing ? 'Pause' : 'Play' }}</Button
              >
              <Button
                variant="outline"
                size="icon"
                aria-label="Reset animation"
                @click="resetPlayback"
                ><Icon icon="mdi:restore"
              /></Button>
            </div>
          </div>
          <div class="flex items-center gap-4">
            <span class="w-12 shrink-0 text-xs tabular-nums"
              >{{
                Math.round(phase * 100)
                  .toString()
                  .padStart(2, '0')
              }}%</span
            >
            <!-- @vue-ignore -->
            <Slider
              :model-value="[phase * 100]"
              :max="100"
              :step="1"
              aria-label="Animation position"
              @update:model-value="seek"
            />
            <span class="shrink-0 text-xs text-theme-primary/50"
              >{{ Number(duration.toFixed(2)) }} s</span
            >
          </div>
          <span v-if="motion" class="text-xs text-theme-primary/70"
            >{{ motion.source }} · {{ motion.frames }} frames</span
          >
          <div
            v-else-if="activeState"
            class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-theme-primary/55"
          >
            <span>STATE {{ activeState.state }} → {{ activeState.clip }}</span>
            <span>{{ activeState.wrapMode }}</span>
            <span>blend {{ activeState.transitionDuration.toFixed(1) }}s</span>
            <span v-if="activeEvents.length" class="flex flex-wrap gap-x-2">
              <span v-for="(event, index) in activeEvents" :key="index"
                >{{ (event.time * duration).toFixed(2) }}s {{ eventLabel(event) }}</span
              >
            </span>
          </div>
          <div class="flex items-center justify-between gap-4 text-xs">
            <span class="text-theme-primary/60">PLAYBACK SPEED</span>
            <ToggleGroup
              type="single"
              :model-value="String(speed)"
              size="sm"
              variant="outline"
              @update:model-value="
                (v) => {
                  if (v) speed = Number(v)
                }
              "
            >
              <ToggleGroupItem value="0.25">¼×</ToggleGroupItem
              ><ToggleGroupItem value="0.5">½×</ToggleGroupItem
              ><ToggleGroupItem value="1">1×</ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>
      </section>

      <aside
        class="flex min-w-0 flex-col gap-4 rounded-lg border border-theme-glow bg-surface p-5"
        aria-label="Character configuration"
      >
        <ToggleGroup
          type="single"
          variant="outline"
          :model-value="petsMode ? 'pets' : 'dwellers'"
          @update:model-value="
            (v) => {
              if (v) petsMode = v === 'pets'
            }
          "
        >
          <ToggleGroupItem value="dwellers">Dwellers</ToggleGroupItem>
          <ToggleGroupItem value="pets">Pets</ToggleGroupItem>
        </ToggleGroup>
        <template v-if="pet">
          <ToggleGroup
            type="single"
            variant="outline"
            class="flex-wrap"
            :model-value="species"
            @update:model-value="
              (v) => {
                if (v && PET_SPECIES.includes(v as PetSpecies)) species = v as PetSpecies
              }
            "
          >
            <ToggleGroupItem v-for="name in PET_SPECIES" :key="name" :value="name">{{
              speciesLabels[name]
            }}</ToggleGroupItem>
          </ToggleGroup>
          <label for="coat">Coat</label>
          <Select :model-value="String(coat)" @update:model-value="(v) => (coat = Number(v))">
            <SelectTrigger id="coat" aria-label="Coat" class="w-full"
              ><SelectValue
            /></SelectTrigger>
            <SelectContent
              ><template v-for="(name, i) in coats[species]" :key="i"
                ><SelectItem v-if="name" :value="String(i)">{{ name }}</SelectItem></template
              ></SelectContent
            >
          </Select>
          <template v-if="clip === 'idle' || clip === 'attack'">
            <label for="variant">Animation variant</label>
            <Select
              :model-value="clip === 'idle' ? idle : attack"
              @update:model-value="
                (v) => {
                  if (typeof v === 'string') {
                    if (clip === 'idle') idle = v
                    else attack = v
                  }
                }
              "
            >
              <SelectTrigger id="variant" aria-label="Animation variant" class="w-full"
                ><SelectValue
              /></SelectTrigger>
              <SelectContent
                ><SelectItem
                  v-for="name in clip === 'idle' ? idleOptions : attackOptions"
                  :key="name"
                  :value="name"
                  >{{ name.replaceAll('_', ' ').replace('Idle', 'Idle ') }}</SelectItem
                ></SelectContent
              >
            </Select>
          </template>
        </template>
        <template v-else>
          <div class="flex flex-col gap-3">
            <label for="character-select" class="text-lg font-bold">Character</label>
            <Select :model-value="character" @update:model-value="selectCharacter">
              <SelectTrigger class="w-full" id="character-select" aria-label="Character"
                ><SelectValue
              /></SelectTrigger>
              <SelectContent>
                <SelectItem v-for="member in roster" :key="member.id" :value="member.id">{{
                  member.name
                }}</SelectItem>
              </SelectContent>
            </Select>
            <div class="flex items-center justify-between">
              <Button variant="outline" size="sm" @click="stepCharacter(-1)">Previous</Button>
              <span class="text-xs">{{ index + 1 }} / {{ roster.length }}</span>
              <Button variant="outline" size="sm" @click="stepCharacter(1)">Next</Button>
            </div>
          </div>
          <div v-if="robot" class="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              :aria-pressed="tools.left"
              @click="tools.left = !tools.left"
              >Left tool</Button
            >
            <Button
              variant="outline"
              size="sm"
              :aria-pressed="tools.saw"
              @click="tools.saw = !tools.saw"
              >Saw arm</Button
            >
          </div>
          <template v-else>
            <div
              v-for="control in assembledMeta ? controls : []"
              v-show="control.key !== 'headwear' || appearance.outfit !== 'pregnant'"
              :key="control.key"
              class="flex flex-col gap-2"
            >
              <label
                :for="control.key"
                class="text-xs uppercase tracking-wider text-theme-primary/60"
                >{{ control.label }}</label
              >
              <Select
                :model-value="appearance[control.key]"
                @update:model-value="setAppearance(control.key, $event)"
              >
                <SelectTrigger class="w-full" :id="control.key" :aria-label="control.label"
                  ><SelectValue
                /></SelectTrigger>
                <SelectContent
                  ><SelectGroup>
                    <SelectItem v-for="(label, key) in control.choices" :key="key" :value="key">{{
                      label
                    }}</SelectItem>
                  </SelectGroup></SelectContent
                >
              </Select>
            </div>
            <p v-if="coveredInk" role="status" class="text-xs text-theme-primary/70">
              Ink covered by clothing. Choose Raider to see the body set or Combat armor for arm
              tattoos.
            </p>
            <div class="flex flex-col gap-2">
              <label
                id="weapon-label"
                for="weapon-select"
                class="text-xs uppercase tracking-wider text-theme-primary/60"
                >Weapon</label
              >
              <Select
                :model-value="weapon"
                @update:model-value="
                  (v) => {
                    if (isStudyWeapon(v)) {
                      specialist = ''
                      weapon = v
                      if (attackSelected) clip = 'attack'
                    }
                  }
                "
                ><SelectTrigger class="w-full" id="weapon-select" aria-label="Weapon"
                  ><SelectValue /></SelectTrigger
                ><SelectContent
                  ><SelectGroup
                    ><SelectItem value="none">Unarmed</SelectItem
                    ><SelectItem v-for="(gun, id) in firearms" :key="id" :value="id">{{
                      gun.label
                    }}</SelectItem></SelectGroup
                  ></SelectContent
                ></Select
              >
            </div>
            <div v-if="assembledMeta" class="flex flex-col gap-2">
              <label
                id="tool-label"
                for="tool-select"
                class="text-xs uppercase tracking-wider text-theme-primary/60"
                >Tool prop</label
              >
              <Select
                :model-value="tool"
                @update:model-value="
                  (v) => {
                    if (typeof v === 'string' && Object.hasOwn(toolChoices, v)) tool = v
                  }
                "
                ><SelectTrigger class="w-full" id="tool-select" aria-label="Tool prop"
                  ><SelectValue /></SelectTrigger
                ><SelectContent
                  ><SelectGroup
                    ><SelectItem v-for="(label, key) in toolChoices" :key="key" :value="key">{{
                      label
                    }}</SelectItem></SelectGroup
                  ></SelectContent
                ></Select
              >
            </div>
            <Button
              variant="outline"
              size="sm"
              @click="
                appearance = originalLook();
                weapon = 'none';
                tool = 'none'
              "
              >Restore original look</Button
            >
          </template>
        </template>
        <div class="flex flex-col gap-3 border-t border-theme-glow pt-5">
          <h3 class="text-xs uppercase tracking-wider text-theme-primary/60">Round-trip check</h3>
          <Button variant="outline" @click="reloadRig"
            ><Icon icon="mdi:restore" v-bind="iconAttrs" />Reload exported rig</Button
          >
          <div class="grid grid-cols-2 gap-2">
            <Button variant="outline" size="sm" @click="exportRig"
              ><Icon icon="mdi:download" v-bind="iconAttrs" />Rig JSON</Button
            ><Button
              variant="outline"
              size="sm"
              @click="
                download(
                  pet ? 'pets.atlas' : 'dwellers.atlas',
                  pet ? PET_ATLAS : ATLAS_TEXT,
                  'text/plain'
                )
              "
              >Atlas</Button
            >
          </div>
          <a
            v-if="pet"
            class="text-sm underline"
            :href="ATLAS_IMAGES['pets.webp']"
            download="pets.webp"
            >Download pet artwork</a
          >
          <a
            v-if="!pet && !robot"
            class="text-sm underline"
            :href="ATLAS_IMAGES['adornments.svg']"
            download="adornments.svg"
            >Download tattoo and piercing artwork</a
          >
          <a
            v-if="!pet && !robot"
            class="text-sm underline"
            :href="ATLAS_IMAGES['hair-styles.webp']"
            download="hair-styles.webp"
            >Download hair style artwork</a
          >
          <a
            v-if="!pet && !robot"
            class="text-sm underline"
            :href="ATLAS_IMAGES['raider-hair.webp']"
            download="raider-hair.webp"
            >Download raider hair artwork</a
          >
          <p v-if="status" role="status" class="text-xs leading-5 text-theme-primary/65">
            {{ status }}
          </p>
        </div>
      </aside>
    </div>
    <footer class="border-t border-theme-glow pt-5 text-xs leading-6 text-theme-primary/65">
      Pause and switch characters to compare the same frame. Rig JSON includes the selected
      appearance and equipment.
    </footer>
  </section>
</template>
