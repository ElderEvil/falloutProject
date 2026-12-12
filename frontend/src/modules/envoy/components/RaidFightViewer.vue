<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useIntervalFn } from '@vueuse/core'
import { Icon } from '@iconify/vue/offline'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import { Progress } from '@/core/components/ui/progress'
import type { Raid } from '../models/envoy'

/**
 * Watches one settled raid. The server resolves the whole fight in a single
 * transaction, so the journal is the fight: this steps through it, never writing
 * anything back. Both participants open the same recording; the opponent's vault
 * stays fogged because its interior is not theirs to see.
 */
const props = defineProps<{ open: boolean; raid: Raid | null }>()
const emit = defineEmits<{ 'update:open': [open: boolean] }>()

interface JournalEntry {
  kind?: string
  side?: string
  actor?: string
  target?: string
  damage?: number
  message?: string
}

const entries = computed<JournalEntry[]>(() => (props.raid?.journal ?? []) as JournalEntry[])
/** How much of the recording has been shown so far. */
const revealed = ref(0)
const playing = ref(false)

const finished = computed(() => revealed.value >= entries.value.length)
const yourSide = computed<'challenger' | 'defender'>(() =>
  props.raid?.incoming ? 'defender' : 'challenger'
)
const opponentSide = computed(() => (yourSide.value === 'challenger' ? 'defender' : 'challenger'))

const sideTitle = computed(() =>
  yourSide.value === 'challenger' ? 'YOUR RAID PARTY' : 'YOUR DOOR GUARDS'
)

interface Fighter {
  name: string
  side: string
  taken: number
}

/** Names are already in the journal, so the roster is stable before playback starts. */
const fighters = computed<Fighter[]>(() => {
  const map = new Map<string, Fighter>()
  for (const entry of entries.value) {
    if (entry.kind !== 'hit') continue
    const targetSide = entry.side === 'challenger' ? 'defender' : 'challenger'
    if (entry.target && !map.has(entry.target))
      map.set(entry.target, { name: entry.target, side: targetSide, taken: 0 })
    if (entry.actor && !map.has(entry.actor))
      map.set(entry.actor, { name: entry.actor, side: entry.side ?? 'challenger', taken: 0 })
  }
  return [...map.values()]
})

/** Damage only counts once its line has been shown, so the bars keep pace with the log. */
const damageShown = computed(() => {
  const totals: Record<string, number> = {}
  for (const entry of entries.value.slice(0, revealed.value)) {
    if (entry.kind !== 'hit' || !entry.target) continue
    totals[entry.target] = (totals[entry.target] ?? 0) + Number(entry.damage ?? 0)
  }
  return totals
})

const heaviest = computed(() =>
  Math.max(1, ...fighters.value.map((fighter) => damageShown.value[fighter.name] ?? 0))
)

const casualties = computed(() => new Set(props.raid?.casualties ?? []))

const lineup = computed(() =>
  fighters.value
    .filter((fighter) => fighter.side === yourSide.value)
    .map((fighter) => ({ ...fighter, taken: damageShown.value[fighter.name] ?? 0 }))
)

const opposition = computed(() =>
  fighters.value
    .filter((fighter) => fighter.side === opponentSide.value)
    .map((fighter) => ({ ...fighter, taken: damageShown.value[fighter.name] ?? 0 }))
)

const visibleLog = computed(() => entries.value.slice(0, revealed.value))
const outcome = computed(() =>
  finished.value ? entries.value.find((entry) => entry.kind === 'outcome') : undefined
)

const result = computed(() => {
  if (!props.raid || !finished.value) return null
  const won = props.raid.outcome === (props.raid.incoming ? 'defender' : 'attacker')
  const loot: string[] = []
  if (props.raid.loot_caps > 0) loot.push(`${props.raid.loot_caps} caps`)
  if (props.raid.loot_item)
    loot.push(
      props.raid.loot_carrier
        ? `${props.raid.loot_item} (${props.raid.loot_carrier})`
        : props.raid.loot_item
    )
  return { won, loot: loot.join(' · ') }
})

function step(): void {
  if (finished.value) {
    playing.value = false
    return
  }
  revealed.value += 1
  if (finished.value) playing.value = false
}

const { pause: pauseTicker, resume: resumeTicker } = useIntervalFn(step, 700, { immediate: false })

watch(playing, (on) => (on ? resumeTicker() : pauseTicker()))

function togglePlay(): void {
  if (finished.value) {
    revealed.value = 0
  }
  playing.value = !playing.value
}

function skip(): void {
  playing.value = false
  revealed.value = entries.value.length
}

function close(): void {
  emit('update:open', false)
}

watch(
  () => props.open,
  (open) => {
    playing.value = false
    revealed.value = 0
    if (!open) pauseTicker()
  }
)
</script>

<template>
  <TerminalModal
    :open="open"
    :title="raid ? `RAID ON VAULT ${raid.target_number}` : 'RAID'"
    icon="mdi:sword-cross"
    size="xl"
    @update:open="emit('update:open', $event)"
    @close="close"
  >
    <div class="flex flex-col gap-4">
      <div class="grid gap-3 sm:grid-cols-2">
        <section class="rounded border border-theme-primary/30 bg-surface-sunken p-3">
          <p class="text-[0.65rem] font-bold tracking-[0.12em] text-theme-primary/60">
            {{ sideTitle }}
          </p>
          <ul v-if="lineup.length" class="mt-2 flex flex-col gap-2">
            <li v-for="fighter in lineup" :key="fighter.name" class="flex flex-col gap-1">
              <span class="flex items-center justify-between text-xs text-theme-primary">
                <span>{{ fighter.name }}</span>
                <Badge
                  v-if="casualties.has(fighter.name)"
                  variant="outline"
                  class="border-danger/60 text-danger"
                >
                  OUT
                </Badge>
              </span>
              <Progress :model-value="(fighter.taken / heaviest) * 100" class="h-1.5" />
            </li>
          </ul>
          <p v-else class="mt-2 text-xs text-theme-primary/50">No one engaged yet.</p>
        </section>

        <section
          class="relative overflow-hidden rounded border border-theme-primary/30 bg-surface p-3"
        >
          <p class="text-[0.65rem] font-bold tracking-[0.12em] text-theme-primary/60">
            VAULT {{ raid?.target_number }} · INTERIOR UNKNOWN
          </p>
          <ul class="mt-2 flex flex-col gap-2">
            <li v-for="fighter in opposition" :key="fighter.name" class="flex flex-col gap-1">
              <span class="flex items-center justify-between text-xs text-theme-primary">
                <span>{{ fighter.name }}</span>
                <Badge
                  v-if="casualties.has(fighter.name)"
                  variant="outline"
                  class="border-danger/60 text-danger"
                >
                  OUT
                </Badge>
              </span>
              <Progress :model-value="(fighter.taken / heaviest) * 100" class="h-1.5" />
            </li>
          </ul>
          <!-- Fog: the door answers, the layout behind it never does. -->
          <div
            class="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(45deg,transparent_0,transparent_6px,currentColor_6px,currentColor_12px)] text-theme-primary/10"
            aria-hidden="true"
          />
          <div
            class="mt-3 flex items-center gap-1.5 text-[0.65rem] tracking-[0.12em] text-theme-primary/40"
          >
            <Icon icon="mdi:eye-off-outline" />
            SEEING THE DOOR ONLY
          </div>
        </section>
      </div>

      <section class="flex flex-col gap-2">
        <p class="text-[0.65rem] font-bold tracking-[0.12em] text-theme-primary/60">FIGHT LOG</p>
        <ol
          class="flex max-h-52 flex-col gap-1 overflow-y-auto border-l-2 border-theme-primary/30 pl-3 text-xs text-theme-primary/80"
        >
          <li
            v-for="(entry, index) in visibleLog"
            :key="index"
            :class="entry.kind === 'outcome' ? 'font-bold text-theme-primary' : ''"
          >
            {{ entry.message }}
          </li>
          <li v-if="!visibleLog.length" class="text-theme-primary/40">
            Recording ready. Press play, or step through it.
          </li>
        </ol>
      </section>

      <section
        v-if="result"
        class="flex flex-wrap items-center justify-between gap-2 rounded border border-theme-primary/30 bg-surface-raised p-3"
      >
        <Badge
          variant="outline"
          :class="
            result.won ? 'border-theme-primary text-theme-primary' : 'border-danger/70 text-danger'
          "
        >
          {{ outcome?.message ?? (result.won ? 'VICTORY' : 'DEFEAT') }}
        </Badge>
        <span class="text-xs text-theme-primary/80">{{ result.loot || 'No loot' }}</span>
      </section>
    </div>

    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-between gap-2">
        <span class="text-xs tracking-[0.12em] text-theme-primary/60">
          {{ revealed }} / {{ entries.length }} LINES
        </span>
        <div class="flex items-center gap-2">
          <Button variant="outline" size="sm" :disabled="finished" @click="step">STEP</Button>
          <Button variant="outline" size="sm" :disabled="finished" @click="skip">SKIP</Button>
          <Button variant="default" size="sm" @click="togglePlay">
            <Icon :icon="playing ? 'mdi:pause' : 'mdi:play'" class="mr-1 h-4 w-4" />
            {{ finished ? 'REPLAY' : playing ? 'PAUSE' : 'PLAY' }}
          </Button>
        </div>
      </div>
    </template>
  </TerminalModal>
</template>
