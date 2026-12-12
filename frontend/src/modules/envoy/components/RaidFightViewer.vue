<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useIntervalFn } from '@vueuse/core'
import { Icon } from '@iconify/vue/offline'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import { Progress } from '@/core/components/ui/progress'
import { raidLootLabel, type Raid, type RaidJournalEntry } from '../models/envoy'

/**
 * Watches one settled raid. The server resolves the whole fight in a single
 * transaction, so the journal is the fight: this steps through it, never writing
 * anything back. Both participants open the same recording; the opponent's vault
 * interior stays closed, the dwellers who came to the door do not.
 */
const props = defineProps<{ open: boolean; raid: Raid | null }>()
const emit = defineEmits<{ 'update:open': [open: boolean] }>()

const entries = computed<RaidJournalEntry[]>(() => props.raid?.journal ?? [])
/** How much of the recording has been shown so far. */
const revealed = ref(0)
const playing = ref(false)

const finished = computed(() => revealed.value >= entries.value.length)
const empty = computed(() => entries.value.length === 0)
const incoming = computed(() => props.raid?.incoming === true)
const yourSide = computed(() => (incoming.value ? 'defender' : 'challenger'))
const opponentSide = computed(() => (incoming.value ? 'challenger' : 'defender'))
const yourTitle = computed(() => (incoming.value ? 'YOUR DOOR GUARDS' : 'YOUR RAID PARTY'))
const opponentTitle = computed(() => `VAULT ${props.raid?.target_number ?? ''} · DOOR`)
const title = computed(() =>
  incoming.value
    ? `RAID FROM VAULT ${props.raid?.target_number ?? ''}`
    : `RAID ON VAULT ${props.raid?.target_number ?? ''}`
)

interface Fighter {
  key: string
  name: string
  side: string
}

/** Names are already in the journal, so the roster is stable before playback starts. */
const fighters = computed<Fighter[]>(() => {
  const map = new Map<string, Fighter>()
  for (const entry of entries.value) {
    if (entry.kind !== 'hit') continue
    const targetSide = entry.side === 'challenger' ? 'defender' : 'challenger'
    const targetKey = entry.target_id ?? entry.target
    if (targetKey && entry.target && !map.has(targetKey))
      map.set(targetKey, { key: targetKey, name: entry.target, side: targetSide })
    const actorKey = entry.actor_id ?? entry.actor
    if (actorKey && entry.actor && !map.has(actorKey))
      map.set(actorKey, { key: actorKey, name: entry.actor, side: entry.side ?? 'challenger' })
  }
  return [...map.values()]
})

/** Damage only counts once its line has been shown, so the bars keep pace with the log. */
const damageShown = computed(() => {
  const totals: Record<string, number> = {}
  for (const entry of entries.value.slice(0, revealed.value)) {
    if (entry.kind !== 'hit') continue
    const key = entry.target_id ?? entry.target
    if (!key) continue
    totals[key] = (totals[key] ?? 0) + Number(entry.damage ?? 0)
  }
  return totals
})

const heaviest = computed(() =>
  Math.max(1, ...fighters.value.map((fighter) => damageShown.value[fighter.key] ?? 0))
)

const casualties = computed(() => new Set(props.raid?.casualties ?? []))

function lineup(side: string) {
  return fighters.value
    .filter((fighter) => fighter.side === side)
    .map((fighter) => ({ ...fighter, taken: damageShown.value[fighter.key] ?? 0 }))
}

const sides = computed(() => [
  { key: 'yours', title: yourTitle.value, fog: false, roster: lineup(yourSide.value) },
  { key: 'theirs', title: opponentTitle.value, fog: true, roster: lineup(opponentSide.value) },
])

const visibleLog = computed(() => entries.value.slice(0, revealed.value))
const outcome = computed(() =>
  finished.value ? entries.value.find((e) => e.kind === 'outcome') : undefined
)

const result = computed(() => {
  if (!props.raid || !finished.value) return null
  return {
    won: props.raid.outcome === (incoming.value ? 'defender' : 'attacker'),
    loot: raidLootLabel(props.raid),
  }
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
  if (finished.value) revealed.value = 0
  playing.value = !playing.value
}

function skip(): void {
  playing.value = false
  revealed.value = entries.value.length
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
    :title="title"
    icon="mdi:sword-cross"
    size="xl"
    @update:open="emit('update:open', $event)"
    @close="emit('update:open', false)"
  >
    <div class="flex flex-col gap-4">
      <div class="grid gap-3 sm:grid-cols-2">
        <section
          v-for="side in sides"
          :key="side.key"
          class="flex flex-col rounded border border-theme-primary/30 bg-surface-sunken p-3"
        >
          <p class="text-[0.65rem] font-bold tracking-[0.12em] text-theme-primary/60">
            {{ side.title }}
          </p>

          <!-- Fog: the door answers; the rooms behind it stay closed. The fighters do not. -->
          <div
            v-if="side.fog"
            class="relative mt-2 flex h-12 items-center justify-center overflow-hidden rounded border border-theme-primary/20 bg-surface text-[0.6rem] font-bold tracking-[0.12em] text-theme-primary/40"
          >
            <div
              class="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(45deg,transparent_0,transparent_6px,currentColor_6px,currentColor_12px)] text-theme-primary/10"
              aria-hidden="true"
            />
            <Icon icon="mdi:door-closed-lock" class="mr-1.5 h-3.5 w-3.5" />
            INTERIOR UNKNOWN
          </div>

          <ul v-if="side.roster.length" class="mt-2 flex flex-col gap-2">
            <li v-for="fighter in side.roster" :key="fighter.key" class="flex flex-col gap-1">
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
          <li v-if="empty" class="text-theme-primary/40">
            No recording: this raid ended without a fight.
          </li>
          <li v-else-if="!visibleLog.length" class="text-theme-primary/40">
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
        <div v-if="!empty" class="flex items-center gap-2">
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
