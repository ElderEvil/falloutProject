<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import PageHeader from '@/core/components/common/PageHeader.vue'
import VaultPageShell from '@/core/components/common/VaultPageShell.vue'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/core/components/ui/card'
import { useToast } from '@/core/composables/useToast'
import { formatDateTime } from '@/core/utils/format'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import DwellerPartyPicker from '../components/DwellerPartyPicker.vue'
import { usePvpStore } from '../stores/pvp'

const route = useRoute()
const pvpStore = usePvpStore()
const { filter: dwellerFilter } = useDwellerStore()
const toast = useToast()
const vaultId = computed(() => route.params.id as string)
const selectedIds = ref<string[]>([])
const loadError = ref<string | null>(null)
const isRetrying = ref(false)
const roster = computed(() =>
  dwellerFilter.allDwellers.filter((dweller) => dweller.status !== 'dead')
)
const selectedCount = computed(() => selectedIds.value.length)
const journal = computed(() => pvpStore.displayedDuel?.journal ?? [])
const winnerName = computed(() => {
  const duel = pvpStore.displayedDuel
  if (!duel?.outcome) return ''
  return duel.outcome === 'challenger'
    ? duel.challenger_party.vault_name
    : duel.defender_party?.vault_name
})

const LOAD_ERROR = 'The duel board could not be loaded. Check your connection and try again.'
let loadSequence = 0

async function load(): Promise<void> {
  const id = vaultId.value
  const requestedDuel = route.query.duel
  // A duel/vault switch starts a new load; the superseded one must not publish
  // its failure over the newer board.
  const sequence = ++loadSequence
  const isCurrent = () => sequence === loadSequence && id === vaultId.value
  isRetrying.value = true
  loadError.value = null
  try {
    const [loaded] = await Promise.all([
      pvpStore.load(id, typeof requestedDuel === 'string' ? requestedDuel : undefined),
      dwellerFilter.fetchAllDwellers(id),
    ])
    if (!isCurrent()) return
    if (!loaded) {
      loadError.value = LOAD_ERROR
      return
    }
    const rosterIds = new Set(roster.value.map((dweller) => dweller.id))
    const retained = selectedIds.value.filter((selected) => rosterIds.has(selected))
    selectedIds.value = retained.length
      ? retained
      : roster.value.slice(0, 3).map((dweller) => dweller.id)
  } catch {
    if (!isCurrent()) return
    loadError.value = LOAD_ERROR
  } finally {
    if (isCurrent()) isRetrying.value = false
  }
}

async function postChallenge(): Promise<void> {
  if (!selectedCount.value || pvpStore.acting) return
  const duel = await pvpStore.post(vaultId.value, selectedIds.value)
  if (duel) toast.success('Challenge posted to the duel board')
}

async function acceptChallenge(duelId: string): Promise<void> {
  if (!selectedCount.value || pvpStore.acting) return
  const duel = await pvpStore.accept(vaultId.value, duelId, selectedIds.value)
  if (duel) toast.success('Duel settled')
}

watch([vaultId, () => route.query.duel], load, { immediate: true })
</script>

<template>
  <VaultPageShell rail terminal>
    <div class="flex flex-col gap-6">
      <PageHeader
        title="Duel Board"
        icon="mdi:sword-cross"
        subtitle="Friendly duels between vaults — nobody is hurt and nothing is stolen."
      >
        <template #actions>
          <Button
            variant="outline"
            size="sm"
            :disabled="pvpStore.loading || pvpStore.acting"
            @click="load"
          >
            <Icon icon="mdi:refresh" :ariaHidden="true" />
            Refresh
          </Button>
        </template>
      </PageHeader>

      <Card>
        <CardHeader>
          <CardTitle>Your duel party</CardTitle>
          <CardDescription>
            Pick up to 3 dwellers for the bout. A friendly duel does not hurt them or interrupt
            their work.
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-4">
          <DwellerPartyPicker
            v-model:selected-ids="selectedIds"
            :roster="roster"
            :loading="pvpStore.loading"
            :disabled="pvpStore.acting"
          />
          <div class="flex flex-wrap items-center gap-3">
            <Button
              :disabled="!selectedCount || pvpStore.hasOpenChallenge || pvpStore.acting"
              @click="postChallenge"
            >
              <Icon icon="mdi:sword" :ariaHidden="true" />
              {{ pvpStore.acting ? 'Working…' : 'Post challenge' }}
            </Button>
            <span v-if="pvpStore.hasOpenChallenge" class="text-xs text-muted-foreground">
              Your current challenge must settle or expire before another can be posted.
            </span>
          </div>
        </CardContent>
      </Card>

      <Card v-if="pvpStore.ownOpenDuel">
        <CardHeader>
          <CardTitle>Your open challenge</CardTitle>
          <CardDescription>
            Expires {{ formatDateTime(pvpStore.ownOpenDuel.expires_at) }}
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-wrap items-center gap-3">
          <Badge variant="outline" class="capitalize">
            {{ pvpStore.ownOpenDuel.challenger_party.power_band }} band
          </Badge>
          <span>{{ pvpStore.ownOpenDuel.challenger_party.member_names.join(', ') }}</span>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Open challenges</CardTitle>
          <CardDescription>
            Answering settles the duel immediately. Your selected party is the defending side.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p v-if="pvpStore.loading" class="text-sm text-muted-foreground">
            Loading the duel board…
          </p>
          <div
            v-else-if="loadError"
            role="alert"
            class="flex flex-wrap items-center gap-3 rounded border-2 border-danger/60 bg-danger/10 px-3 py-2"
          >
            <Icon
              icon="mdi:alert-octagon"
              class="h-5 w-5 shrink-0 text-danger"
              :ariaHidden="true"
            />
            <p class="min-w-0 flex-1 text-sm text-danger/90">{{ loadError }}</p>
            <Button
              variant="outline"
              size="sm"
              :disabled="isRetrying"
              aria-label="Retry loading the duel board"
              @click="load"
            >
              <Icon
                :icon="isRetrying ? 'mdi:loading' : 'mdi:refresh'"
                :class="{ 'animate-spin': isRetrying }"
                :ariaHidden="true"
              />
              Retry
            </Button>
          </div>
          <p v-else-if="!pvpStore.board.length" class="text-sm text-muted-foreground">
            No challenges are waiting. Post yours for another vault to answer.
          </p>
          <ul v-else class="flex flex-col gap-3">
            <li
              v-for="entry in pvpStore.board"
              :key="entry.duel_id"
              class="flex flex-col gap-3 rounded border border-border p-3 sm:flex-row sm:items-center"
            >
              <div class="min-w-0 flex-1">
                <p class="font-bold">{{ entry.challenger_vault_name }}</p>
                <p class="text-sm text-muted-foreground">{{ entry.member_names.join(', ') }}</p>
                <p class="text-xs text-muted-foreground">
                  <span class="capitalize">{{ entry.power_band }}</span> band ·
                  {{ entry.party_size }} dwellers · expires {{ formatDateTime(entry.expires_at) }}
                </p>
                <p
                  v-if="entry.stake_caps > 0"
                  class="text-xs font-bold tracking-[0.12em] text-foreground"
                >
                  STAKES {{ entry.stake_caps }} CAPS
                </p>
              </div>
              <Button
                :disabled="!selectedCount || pvpStore.acting"
                @click="acceptChallenge(entry.duel_id)"
              >
                Accept
              </Button>
            </li>
          </ul>
        </CardContent>
      </Card>

      <Card
        v-if="
          pvpStore.displayedDuel?.status === 'ACCEPTED' && pvpStore.displayedDuel.defender_party
        "
      >
        <CardHeader>
          <CardTitle>{{ winnerName }} wins</CardTitle>
          <CardDescription>Result and round-by-round replay from the server.</CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-4">
          <div class="grid gap-3 sm:grid-cols-2">
            <div class="rounded border border-border p-3">
              <p class="font-bold">{{ pvpStore.displayedDuel.challenger_party.vault_name }}</p>
              <p class="text-sm text-muted-foreground">
                {{ pvpStore.displayedDuel.challenger_party.member_names.join(', ') }}
              </p>
            </div>
            <div class="rounded border border-border p-3">
              <p class="font-bold">{{ pvpStore.displayedDuel.defender_party.vault_name }}</p>
              <p class="text-sm text-muted-foreground">
                {{ pvpStore.displayedDuel.defender_party.member_names.join(', ') }}
              </p>
            </div>
          </div>
          <ol class="max-h-72 overflow-y-auto rounded border border-border bg-muted p-3 text-sm">
            <li v-for="(entry, index) in journal" :key="index" class="flex gap-3">
              <span class="shrink-0 tabular-nums text-muted-foreground">
                {{ String(entry.round_seq).padStart(2, '0') }}
              </span>
              <span>{{ entry.message }}</span>
            </li>
          </ol>
        </CardContent>
      </Card>
    </div>
  </VaultPageShell>
</template>
