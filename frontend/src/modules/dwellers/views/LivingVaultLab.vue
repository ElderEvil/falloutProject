<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Button } from '@/core/components/ui/button'
import { TooltipProvider } from '@/core/components/ui/tooltip'
import { Switch } from '@/core/components/ui/switch'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/core/components/ui/select'
import { useVisualEffects } from '@/core/composables/useVisualEffects'
import { SHAFT_X, UNITS_PER_ROOM } from '@/modules/rooms/models/grid'
import images from '@/modules/rooms/models/roomGridImages.json'
import { readDwellerTemplates } from '../api/management'
import { IncidentStatus, IncidentType } from '@/modules/combat/models/incident'
import { invaderCount, type RoomAftermath, type RoomIncident } from '../models/roomIncident'
import { Icon } from '@iconify/vue/offline'
import { getDwellerDisplayName } from '../models/dweller'
import VaultActor from '../dev/components/VaultActor.vue'
import { previewTravel } from '../dev/models/previewTravel'
import { vaultPet } from '../dev/models/vaultPet'
import DwellerPortrait from '../components/DwellerPortrait.vue'
import RoomDwellers from '../components/RoomDwellers.vue'
import { useDwellerTravel } from '../composables/useDwellerTravel'
import type { DwellerShort } from '../models/dweller'

import type { Room } from '@/modules/rooms/models/room'
function room(
  name: string,
  width: number,
  category: Room['category'],
  ability: Room['ability'],
  art = name
) {
  const key = name === 'Vault Door' ? 'Vault Door Adv' : `FOS ${art} 1-${width}`
  return {
    name,
    category,
    ability,
    units: width * UNITS_PER_ROOM,
    image: images[`/static/room_images/${key}.png` as keyof typeof images],
  }
}
const shaft = { name: 'Lift', category: 'misc.' as const, ability: null, units: 1, image: '' }
const floors = [
  [
    room('Vault Door', SHAFT_X / UNITS_PER_ROOM, 'misc.', null),
    shaft,
    room('Power Generator', 3, 'production', 'strength', 'Power'),
    room('Diner', 2, 'production', 'agility'),
  ],
  [
    room('Medbay', 2, 'production', 'intelligence'),
    shaft,
    room('Living Quarters', 3, 'capacity', 'charisma'),
    room('Weight Room', 2, 'training', 'strength'),
  ],
  [
    room('Science Lab', 2, 'production', 'intelligence', 'Scilab'),
    shaft,
    room('Storage', 1, 'capacity', 'endurance'),
    room('Water Treatment', 3, 'production', 'perception', 'Water1'),
    room('Armory', 1, 'training', 'perception'),
  ],
]
const rooms = floors.flat().filter((r) => r !== shaft)
// The top floor is ordered by level so all eight body types share a baseline.
const residents = [
  ['Ada', 'Power Generator', 'adult', 'human', null, 30],
  [
    'Bo',
    'Power Generator',
    'child',
    'human',
    null,
    50,
    'variants/child/FOS_Dw_Default_Human_Child_Female_SkinPale_HairBlack',
  ],
  [
    'Cam',
    'Power Generator',
    'teen',
    'human',
    null,
    40,
    'variants/teen/FOS_Dw_Default_Human_Teen_Female_SkinBrown_HairRed',
  ],
  [
    'Dee',
    'Power Generator',
    'elder',
    'human',
    null,
    20,
    'variants/elder/FOS_Dw_Default_Human_Elder_Female_SkinPale_HairGray',
  ],
  ['Eli', 'Power Generator', 'adult', 'ghoul', 'sane', 10, 'base/FOS_Dw_Default_Ghoul_Male_Sane'],
  [
    'Flo',
    'Diner',
    'adult',
    'super_mutant',
    'mild',
    36,
    'base/FOS_Dw_Default_SuperMutant_Male_Mild',
  ],
  [
    'Gus',
    'Diner',
    'adult',
    'super_mutant',
    'average',
    24,
    'base/FOS_Dw_Default_SuperMutant_Male_Average',
  ],
  [
    'Hope',
    'Diner',
    'adult',
    'super_mutant',
    'behemoth',
    12,
    'base/FOS_Dw_Default_SuperMutant_Male_Behemoth',
  ],
  ['Piper', 'Medbay', 'adult', 'human', null, 26],
  ['Amata', 'Living Quarters', 'adult', 'human', null, 29],
  ['Kit', 'Weight Room', 'adult', 'human', null, 32],
  ['Lou', 'Storage', 'adult', 'synth', 'gen_3', 35, 'base/FOS_Dw_Default_Synth_Female_Gen3'],
] as const
function companion(name: string): NonNullable<DwellerShort['pet']> {
  return {
    id: name,
    name,
    rarity: 'legendary',
    description: null,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
    effect: {
      strength: 0,
      perception: 0,
      endurance: 0,
      charisma: 0,
      intelligence: 0,
      agility: 0,
      luck: 0,
      max_health: 0,
      damage_pct: 0,
      incident_response_pct: 0,
      radiation_resist_pct: 0,
      happiness: 0,
      caps_pct: 0,
      xp_pct: 0,
      training_speed_pct: 0,
      twin_chance_pct: 0,
    },
  }
}
const roster = ref<DwellerShort[]>(
  residents.map(([first_name, room_id, age_group, race, state_of_being, level], i) => ({
    id: `lab-${i}`,
    first_name,
    room_id,
    age_group,
    level,
    visual_attributes: { race, state_of_being },
    last_name: null,
    thumbnail_url: null,
    status: 'working',
    gender: 'female',
    rarity: first_name === 'Piper' || first_name === 'Amata' ? 'legendary' : 'common',
    pet:
      first_name === 'Piper'
        ? companion('Dogmeat')
        : first_name === 'Amata'
          ? companion('Mr. Pebbles')
          : null,
    health: 100,
    max_health: 100,
    effective_max_health: 100,
    radiation: 0,
    happiness: 90,
    strength: 5,
    perception: 5,
    endurance: 5,
    charisma: 5,
    intelligence: 5,
    agility: 5,
    luck: 5,
    is_default_portrait: true,
  }))
)
const fallback = ref(false)
onMounted(async () => {
  try {
    const templates = (await readDwellerTemplates()).filter((d) => d.thumbnail_url)
    roster.value.forEach((d, i) => {
      const fixture = residents[i]?.[6]
      d.thumbnail_url =
        fixture && templates.length
          ? `/static/dweller_thumbnails/${fixture}.webp`
          : (templates[i % templates.length]?.thumbnail_url ?? null)
    })
    fallback.value = !templates.length
  } catch {
    fallback.value = true
  }
})
const paused = ref(false)
const speed = ref(1)
const debug = ref(false)
const reduced = ref(false)
const { prefersReducedMotion } = useVisualEffects()
const enabled = computed(() => !reduced.value && !prefersReducedMotion.value)
useDwellerTravel(roster, enabled, { paused, speed, debug, previewTravel })
const chosen = ref(roster.value[0]!.id)
const selected = computed(() => roster.value.find((d) => d.id === chosen.value)!)
const destination = ref('Medbay')
const incidentRoom = ref('Medbay')
const incident = ref<RoomIncident | null>(null)
const aftermath = ref<(RoomAftermath & { roomId: string }) | null>(null)
// Fights advance one invader at a time; fires a quarter of the containment at a time.
function advance() {
  const fight = incident.value
  if (!fight) return
  const step =
    fight.type === IncidentType.FIRE ? 25 : fight.progress.target / invaderCount(fight.difficulty)
  fight.progress = {
    ...fight.progress,
    current: Math.min(fight.progress.target, fight.progress.current + step),
  }
  if (fight.type !== IncidentType.FIRE) fight.enemies_defeated += 1
}
function finish(outcome: 'victory' | 'defeat') {
  const fight = incident.value
  if (!fight) return
  const loot = outcome === 'victory' ? [{ item_type: 'junk', name: 'Scrap', quantity: 2 }] : []
  aftermath.value = { incidentId: fight.id, outcome, unclaimed: loot, roomId: fight.room_id }
  incident.value = null
}
let serial = 0
function startIncident(type: IncidentType) {
  aftermath.value = null
  const room_id = incidentRoom.value
  incident.value = {
    id: String(++serial),
    type,
    room_id,
    status: IncidentStatus.ACTIVE,
    difficulty: 6,
    enemies_defeated: 0,
    unclaimed_loot: [],
    progress: { current: 0, target: 100, label: 'Containment' },
    rooms_affected:
      type === IncidentType.FIRE
        ? rooms
            .filter((r) => r.name !== room_id)
            .slice(0, 2)
            .map((r) => r.name)
        : [],
  }
}
const homes = new Map<string, string>()
function expedition() {
  const d = selected.value
  if (d.room_id) {
    homes.set(d.id, d.room_id)
    d.status = 'exploring'
    d.room_id = null
  } else {
    d.room_id = homes.get(d.id) ?? destination.value
    d.status = 'working'
  }
}
function randomMoves(count: number) {
  const pool = roster.value.filter((d) => d.room_id)
  while (count-- && pool.length) {
    const [d] = pool.splice(Math.floor(Math.random() * pool.length), 1)
    const targets = rooms.filter((r) => r.name !== d!.room_id)
    d!.room_id = targets[Math.floor(Math.random() * targets.length)]!.name
  }
}
</script>

<template>
  <TooltipProvider>
    <main class="space-y-5">
      <header class="flex flex-wrap items-end justify-between gap-3">
        <span class="text-xs"
          >{{ fallback ? 'Fallback portraits · ' : '' }}{{ roster.length }} residents ·
          {{ enabled ? (paused ? 'Paused' : speed + '× playback') : 'Motion off' }}</span
        >
      </header>
      <div class="flex flex-wrap items-center gap-3">
        <Button variant="outline" @click="paused = !paused">{{ paused ? 'Play' : 'Pause' }}</Button>
        <Button
          v-for="rate in [0.5, 1, 2]"
          :key="rate"
          :variant="speed === rate ? 'default' : 'outline'"
          @click="speed = rate"
          >{{ rate }}×</Button
        >
        <label class="flex items-center gap-2 text-sm"
          ><Switch v-model:checked="reduced" aria-label="Simulate reduced motion" />Simulate reduced
          motion</label
        >
        <label class="flex items-center gap-2 text-sm"
          ><Switch v-model:checked="debug" aria-label="Debug routes" />Debug routes</label
        >
      </div>
      <fieldset class="flex flex-wrap gap-2 rounded border border-theme-glow p-2">
        <legend>Room incident</legend>
        <Select :model-value="incidentRoom" @update:model-value="incidentRoom = String($event)">
          <SelectTrigger aria-label="Incident room"><SelectValue /></SelectTrigger>
          <SelectContent
            ><SelectItem v-for="r in rooms" :key="r.name" :value="r.name">{{
              r.name
            }}</SelectItem></SelectContent
          >
        </Select>
        <Button
          v-for="type in Object.values(IncidentType)"
          :key="type"
          size="sm"
          :variant="incident?.type === type ? 'default' : 'outline'"
          @click="startIncident(type)"
          >{{ type.replaceAll('_', ' ') }}</Button
        >
        <Button size="sm" variant="outline" :disabled="!incident" @click="advance">{{
          incident?.type === IncidentType.FIRE ? 'Contain fire' : 'Defeat one'
        }}</Button>
        <Button size="sm" variant="outline" :disabled="!incident" @click="finish('victory')"
          >Resolve</Button
        >
        <Button size="sm" variant="outline" :disabled="!incident" @click="finish('defeat')"
          >Fail</Button
        >
        <Button
          size="sm"
          variant="outline"
          :disabled="!aftermath?.unclaimed.length"
          @click="aftermath = null"
          >Collect loot</Button
        >
      </fieldset>
      <div
        class="relative isolate overflow-auto rounded-md border border-theme-glow bg-surface-sunken p-2"
        v-bind="{ 'data-vault-scene': '' }"
      >
        <div v-for="(floor, index) in floors" :key="index" class="floor grid min-w-[800px]">
          <section
            v-for="cell in floor"
            :key="cell.name"
            v-bind="{ 'data-units': cell.units, 'data-shaft': cell === shaft ? '' : undefined }"
            class="@container relative m-px flex h-36 flex-col justify-end overflow-hidden border border-theme-glow"
          >
            <div
              v-if="cell === shaft"
              class="grid h-full place-items-center bg-surface-sunken text-xs"
            >
              ↕ {{ index + 1 }}
            </div>
            <template v-else>
              <img
                :src="cell.image"
                alt=""
                class="absolute inset-0 size-full object-cover opacity-65"
              />
              <h2 class="absolute inset-x-0 top-0 bg-surface-sunken/75 px-2 py-1 text-xs uppercase">
                {{ cell.name }}
              </h2>
              <RoomDwellers
                :room-id="cell.name"
                :residents="roster"
                :room="cell"
                :room-x="cell === floor[0] ? 0 : SHAFT_X + 1"
                :incident="
                  incident &&
                  (cell.name === incident.room_id || incident.rooms_affected.includes(cell.name))
                    ? incident
                    : null
                "
                :aftermath="aftermath?.roomId === cell.name ? aftermath : null"
              >
                <template #figure="{ dweller, fighting, living }">
                  <VaultActor
                    :model="
                      living && dweller.rarity === 'legendary'
                        ? getDwellerDisplayName(dweller).toLowerCase()
                        : undefined
                    "
                    :fighting="fighting"
                  >
                    <DwellerPortrait
                      :thumbnail-url="dweller.thumbnail_url"
                      :alt="getDwellerDisplayName(dweller)"
                      :full-figure="living"
                      :image-class="living ? 'size-full' : 'avatar-image'"
                      fallback-class="h-10 w-10 icon-primary"
                    />
                  </VaultActor>
                </template>
                <template #pet="{ pet, fighting, living }">
                  <VaultActor :model="living ? vaultPet(pet) : undefined" :fighting="fighting">
                    <Icon
                      icon="lucide:paw-print"
                      class="dweller-pet pointer-events-none absolute top-0 left-0 size-3 text-theme-primary"
                    />
                  </VaultActor>
                </template>
              </RoomDwellers>
            </template>
          </section>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <Select :model-value="chosen" @update:model-value="chosen = String($event)"
          ><SelectTrigger aria-label="Dweller"
            ><SelectValue
              >{{ selected.first_name }} · {{ selected.room_id ?? 'Wasteland' }}</SelectValue
            ></SelectTrigger
          >
          <SelectContent
            ><SelectItem v-for="d in roster" :key="d.id" :value="d.id"
              >{{ d.first_name }} · {{ d.room_id ?? 'Wasteland' }}</SelectItem
            ></SelectContent
          >
        </Select>
        <span>→</span>
        <Select :model-value="destination" @update:model-value="destination = String($event)"
          ><SelectTrigger aria-label="Destination"><SelectValue /></SelectTrigger>
          <SelectContent
            ><SelectItem v-for="r in rooms" :key="r.name" :value="r.name">{{
              r.name
            }}</SelectItem></SelectContent
          >
        </Select>
        <Button
          :disabled="!selected.room_id || selected.room_id === destination"
          @click="selected.room_id = destination"
          >Move to room</Button
        >
      </div>
      <div class="flex flex-wrap gap-3">
        <Button variant="outline" @click="expedition">{{
          selected.room_id ? 'Send to the wasteland' : 'Come home'
        }}</Button>
        <Button variant="outline" @click="randomMoves(1)">Move a random dweller</Button>
        <Button variant="outline" @click="randomMoves(4)">Room-seeking burst</Button>
      </div>
    </main>
  </TooltipProvider>
</template>

<style scoped>
.floor {
  grid-template-columns: repeat(22, minmax(0, 1fr));
}
[data-units='3'] {
  grid-column: span 3;
}
[data-units='6'] {
  grid-column: span 6;
}
[data-units='9'] {
  grid-column: span 9;
}
</style>
