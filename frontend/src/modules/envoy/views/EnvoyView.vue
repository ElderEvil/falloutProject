<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import PageHeader from '@/core/components/common/PageHeader.vue'
import TerminalConfirmation from '@/core/components/common/TerminalConfirmation.vue'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'
import TerminalLoadingState from '@/core/components/common/TerminalLoadingState.vue'
import VaultPageShell from '@/core/components/common/VaultPageShell.vue'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/core/components/ui/tabs'
import { useToast } from '@/core/composables/useToast'
import { useFeatureFlagsStore } from '@/core/stores/featureFlags'
import { exclusionReason } from '@/modules/dwellers/models/eligibility'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import EnvoyDispatchDialog, { type DispatchOffer } from '../components/EnvoyDispatchDialog.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import HolotapeDeck from '../components/HolotapeDeck.vue'
import EnvoyLog from '../components/EnvoyLog.vue'
import FilingInbox from '../components/FilingInbox.vue'
import SignalList from '../components/SignalList.vue'
import RaidDefencePreview from '../components/RaidDefencePreview.vue'
import RaidDialog from '../components/RaidDialog.vue'
import RaidFightViewer from '../components/RaidFightViewer.vue'
import RaidList from '../components/RaidList.vue'
import {
  raidLootTerms,
  type EnvoyFiling,
  type EnvoySignal,
  type Raid,
  type RadioContact,
  type TreatyKind,
} from '../models/envoy'
import { FILING_LABEL } from '../models/labels'
import { ACCEPT_STANDING, standingUpkeepPct, upkeepAtStanding } from '../models/standing'
import { useEnvoyStore } from '../stores/envoy'
import { useVaultStore } from '@/modules/vault/stores/vault'

const route = useRoute()
const auth = useAuthStore()
const featureFlags = useFeatureFlagsStore()
const envoyStore = useEnvoyStore()
const vaultStore = useVaultStore()
const { filter: dwellerFilter } = useDwellerStore()
const toast = useToast()

const vaultId = computed(() => route.params.id as string)
const activeTab = ref<string | number>(route.query?.tab === 'raids' ? 'raids' : 'signals')
const tapeTarget = ref('')
watch(activeTab, (tab) => {
  if (tab !== 'holotapes') tapeTarget.value = ''
})

function addressTape(signal: EnvoySignal) {
  tapeTarget.value = signal.vault_id
  activeTab.value = 'holotapes'
}
const hailTarget = ref<(RadioContact & { code?: string }) | null>(null)
const responseTarget = ref<{ filing: EnvoyFiling; accept: boolean } | null>(null)
const treatyTarget = ref<{ signal: EnvoySignal; kind: TreatyKind } | null>(null)
const warTarget = ref<EnvoySignal | null>(null)
const raidTarget = ref<EnvoySignal | null>(null)
/** The settled raid whose recording is open; both sides watch the same journal. */
const watchingRaid = ref<Raid | null>(null)
const raidPartyLoading = ref(false)
// The header may still be loading this route while activeVault points at the previous vault.
const raidLethal = computed(() => {
  const mode = vaultStore.loadedVaults[vaultId.value]?.vault_mode
  return mode === 'survival' ? true : mode === 'standard' ? false : null
})
/** True once a sweep has tried and failed to read the flags: the spinner then offers a retry. */
const flagsStalled = ref(false)

const featureOff = computed(() => featureFlags.loaded && !featureFlags.vaultDiplomacy)

/** Counters jump to the section that owns the number. */
function openTab(tab: string): void {
  activeTab.value = tab
}

/**
 * What the terminal is for, at a glance. Each counter opens its section.
 */
const counters = computed(() => [
  {
    key: 'inbox',
    label: 'INBOX',
    value: envoyStore.pendingIncomingCount,
    tab: 'inbox',
    hint: 'unanswered filings',
  },
  {
    key: 'raids',
    label: 'IN FIELD',
    value: envoyStore.raids.filter((raid) => raid.status === 'TRAVELLING').length,
    tab: 'raids',
    hint: 'raids still travelling',
  },
  {
    key: 'war',
    label: 'WAR',
    value: envoyStore.signals.filter((signal) => signal.status === 'WAR').length,
    tab: 'signals',
    hint: 'vaults at war',
  },
  {
    key: 'pacts',
    label: 'PACTS',
    value: envoyStore.signals.filter(
      (signal) => signal.status === 'ACCORD' || signal.status === 'COMPACT'
    ).length,
    tab: 'signals',
    hint: 'treaties standing',
  },
])

/** The offered rung's price comes from config, except a truce, which quotes the war drain it stops. */
/** The standing the pair will hold once this offer is signed: acceptance pays, and the cap holds. */
const quotedStanding = computed(() =>
  Math.min(100, (treatyTarget.value?.signal.standing ?? 0) + ACCEPT_STANDING)
)

const treatyUpkeep = computed(() => {
  const pending = treatyTarget.value
  if (!pending) return 0
  // A truce quotes the war drain it stops, which carries no goodwill discount.
  if (pending.kind === 'CEASEFIRE') return pending.signal.upkeep_per_day
  const base =
    pending.kind === 'ACCORD'
      ? (envoyStore.config?.accord_upkeep ?? 0)
      : (envoyStore.config?.compact_upkeep ?? 0)
  // Accepting raises standing by 5 before a single day is billed, so the quote uses that number.
  return upkeepAtStanding(base, quotedStanding.value)
})

/** The dialog owns the copy; the view owns the numbers both offers quote. */
const hailOffer = computed<DispatchOffer>(() => ({
  variant: 'hail',
  ttlHours: envoyStore.config?.filing_ttl_hours ?? 48,
}))
const treatyOffer = computed<DispatchOffer>(() => ({
  variant: 'treaty',
  kind: treatyTarget.value?.kind ?? 'ACCORD',
  upkeepPerDay: treatyUpkeep.value,
  ceasefireDays: envoyStore.config?.ceasefire_days ?? 7,
  standingPct:
    treatyTarget.value && treatyTarget.value.kind !== 'CEASEFIRE'
      ? standingUpkeepPct(quotedStanding.value)
      : 0,
}))

/** The party picker draws from the living roster. */
const raidRoster = computed(() =>
  dwellerFilter.allDwellers.filter((dweller) => !exclusionReason(dweller, 'raid-party'))
)

const warMessage = computed(
  () =>
    `Declaring war drops standing by 25 at once and puts the pair at WAR. War upkeep runs ${envoyStore.config?.war_upkeep_per_level ?? 0} caps per day for every vault level, and no answer is required — a declaration is an act, not an offer.`
)

const responseTitle = computed(() => {
  const pending = responseTarget.value
  if (!pending) return ''
  if (pending.filing.kind === 'HAIL') return pending.accept ? 'OPEN THE LINE' : 'REFUSE THE HAIL'
  const offer = FILING_LABEL[pending.filing.kind]
  return pending.accept ? `ACCEPT THE ${offer}` : `REFUSE THE ${offer}`
})

const responseMessage = computed(() => {
  const pending = responseTarget.value
  if (!pending) return ''
  if (pending.filing.kind !== 'HAIL') {
    return pending.accept
      ? `Accepting signs the ${pending.filing.kind.toLowerCase()}: the pair moves on the ladder and daily upkeep starts with this answer.`
      : `Refusing costs 5 standing and locks the band for this pair until the refusal window lapses. The log keeps the refusal.`
  }
  const id = pending.filing.from_vault_id
  const signal = envoyStore.signals.find((s) => s.vault_id === id)
  const sender = signal
    ? `${signal.owner_username} (Vault ${signal.number})`
    : envoyStore.vaultLabel(id)
  return pending.accept
    ? `Open a radio line with ${sender}? You’ll be able to send each other voice holotapes.`
    : `Refuse the hail from ${sender}? This temporarily locks the line.`
})

/** Bumped by every sweep and by unmount, so a sweep awaiting flags cannot start a dead view. */
let sweepToken = 0

async function sweep(): Promise<void> {
  const token = ++sweepToken
  // A failed first fetch leaves flags unloaded; without this retry the guard below sticks.
  if (!featureFlags.loaded) await featureFlags.fetchFlags()
  flagsStalled.value = !featureFlags.loaded
  if (token !== sweepToken || !featureFlags.vaultDiplomacy) return
  await envoyStore.start(vaultId.value)
}

function closeHail(open: boolean): void {
  if (!open) hailTarget.value = null
}

function openHail(signal: RadioContact & { code?: string }): void {
  envoyStore.clearActionError()
  hailTarget.value = signal
}

function openResponse(filing: EnvoyFiling, accept: boolean): void {
  envoyStore.clearActionError()
  responseTarget.value = { filing, accept }
}

function respondFromRoster(signal: EnvoySignal, accept: boolean): void {
  const filing = envoyStore.pendingFilingFrom(signal.vault_id)
  if (filing) openResponse(filing, accept)
}

function closeTreaty(open: boolean): void {
  if (!open) treatyTarget.value = null
}

function openTreaty(signal: EnvoySignal, kind: TreatyKind): void {
  envoyStore.clearActionError()
  treatyTarget.value = { signal, kind }
}

function openWar(signal: EnvoySignal): void {
  envoyStore.clearActionError()
  warTarget.value = signal
}

/** Bumped by every open and by a vault switch: a roster read for a closed dialog lands nowhere. */
let raidRosterVersion = 0

/** The picker needs the roster before it can seed a party, so open the read with the dialog. */
async function openRaid(signal: EnvoySignal): Promise<void> {
  envoyStore.clearActionError()
  if (raidLethal.value === null) {
    toast.error('Vault rules unavailable. Wait for this vault to load before sending a raid.')
    return
  }
  raidTarget.value = signal
  void envoyStore.scoutRaid(signal.vault_id)
  const token = ++raidRosterVersion
  if (dwellerFilter.allDwellersLoadedVaultId === vaultId.value) {
    raidPartyLoading.value = false
    return
  }
  raidPartyLoading.value = true
  try {
    await dwellerFilter.fetchAllDwellers(vaultId.value)
  } finally {
    // A switch already emptied the dialog; its roster read must not re-arm it.
    if (token === raidRosterVersion) raidPartyLoading.value = false
  }
}

function closeRaid(open: boolean): void {
  if (!open) raidTarget.value = null
}

async function confirmRaid(dwellerIds: string[]): Promise<void> {
  const target = raidTarget.value
  if (!target || raidLethal.value === null) return
  const raid = await envoyStore.postRaid(target.vault_id, dwellerIds)
  if (!raid) return
  raidTarget.value = null
  toast.success(
    `Raid sent to VAULT ${target.number} — back in ${envoyStore.config?.raid_duration_minutes ?? 30} minutes`
  )
}

async function confirmTreaty(): Promise<void> {
  const pending = treatyTarget.value
  if (!pending) return
  const filed = await envoyStore.fileTreaty(pending.signal.vault_id, pending.kind)
  if (!filed) return
  treatyTarget.value = null
  toast.success(`${pending.kind} filed with VAULT ${pending.signal.number}`)
}

async function confirmWar(): Promise<void> {
  const target = warTarget.value
  if (!target) return
  const declared = await envoyStore.declareWar(target.vault_id)
  if (!declared) return
  warTarget.value = null
  toast.success(`War declared on VAULT ${target.number}`)
}

async function confirmHail(): Promise<void> {
  const target = hailTarget.value
  if (!target) return
  const filed = await envoyStore.hail(target.vault_id, target.code)
  if (!filed) return
  if (target.code) void envoyStore.refresh()
  toast.success(`Hail filed with VAULT ${target.number}`)
  hailTarget.value = null
}

function answerToast(kind: string, accept: boolean): string {
  if (kind === 'HAIL') return accept ? 'Line opened' : 'Hail refused — the band is locked'
  return accept ? `${kind} signed` : `${kind} refused — the band is locked`
}

async function confirmResponse(): Promise<void> {
  const pending = responseTarget.value
  if (!pending) return
  const answered = await envoyStore.respond(pending.filing.filing_id, pending.accept)
  if (!answered) {
    // 409 means the offer is stale: close the dead dialog, name it, and re-read the tray.
    if (envoyStore.actionErrorStatus === 409) {
      toast.error(envoyStore.actionError ?? 'That filing is no longer open.')
      responseTarget.value = null
      await envoyStore.refresh()
    }
    // Any other failure keeps the dialog open so the store's reason stays on screen.
    return
  }
  responseTarget.value = null
  toast.success(answerToast(pending.filing.kind, pending.accept))
}

onMounted(() => {
  void sweep()
})

onBeforeUnmount(() => {
  sweepToken += 1
  envoyStore.stop()
})

watch(vaultId, async () => {
  envoyStore.stop()
  tapeTarget.value = ''
  // The previous vault's dialogs must not answer for the new one.
  hailTarget.value = null
  responseTarget.value = null
  treatyTarget.value = null
  warTarget.value = null
  raidTarget.value = null
  // A recording from the previous vault must not hover over the next one.
  watchingRaid.value = null
  raidRosterVersion += 1
  raidPartyLoading.value = false
  await sweep()
})
</script>

<template>
  <VaultPageShell rail terminal>
    <div class="flex flex-col gap-6">
      <PageHeader
        title="RADIO RELAY"
        icon="mdi:radio-tower"
        subtitle="Find players, exchange hails and send holotapes"
      >
        <template #actions>
          <div
            class="flex items-center gap-1.5"
            :class="envoyStore.refreshing ? 'opacity-60' : ''"
            role="group"
            aria-label="Terminal counters"
          >
            <Button
              v-for="counter in counters"
              :key="counter.key"
              variant="outline"
              size="sm"
              :aria-label="`${counter.value} ${counter.hint}, open ${counter.tab}`"
              class="h-auto min-w-12 flex-col gap-0.5 px-2 py-1 leading-none"
              @click="openTab(counter.tab)"
            >
              <span class="text-[10px] font-bold tracking-[0.12em] text-theme-primary/60">
                {{ counter.label }}
              </span>
              <span
                class="text-sm font-bold tabular-nums"
                :class="counter.value ? 'text-theme-primary' : 'text-theme-primary/40'"
              >
                {{ counter.value }}
              </span>
            </Button>
          </div>
        </template>
      </PageHeader>

      <TerminalEmptyState
        v-if="featureOff"
        icon="mdi:radio-tower"
        title="TERMINAL OFFLINE"
        description="Vault diplomacy is disabled on this server, so every relay route answers 404. The band stays silent until an operator enables vault diplomacy."
      />

      <div v-else-if="!featureFlags.loaded || (envoyStore.loading && !envoyStore.signals.length)">
        <TerminalLoadingState message="Tuning the emergency band..." />
        <div v-if="flagsStalled" class="text-center">
          <Button variant="secondary" size="sm" @click="sweep">
            <Icon icon="mdi:refresh" :ariaHidden="true" />
            Retry sweep
          </Button>
        </div>
      </div>

      <Alert
        v-else-if="envoyStore.errorMessage && !envoyStore.signals.length"
        variant="destructive"
      >
        <Icon icon="mdi:alert-circle-outline" />
        <AlertTitle>BAND UNREADABLE</AlertTitle>
        <AlertDescription>
          {{ envoyStore.errorMessage }}
          <Button variant="secondary" size="sm" class="mt-2" @click="sweep">
            <Icon icon="mdi:refresh" :ariaHidden="true" />
            Retry sweep
          </Button>
        </AlertDescription>
      </Alert>

      <template v-else>
        <Alert v-if="envoyStore.errorMessage" variant="destructive">
          <Icon icon="mdi:alert-circle-outline" />
          <AlertTitle>LAST SWEEP FAILED</AlertTitle>
          <AlertDescription>
            {{ envoyStore.errorMessage }} The roster below is the last answer the band returned.
          </AlertDescription>
        </Alert>

        <Tabs v-model="activeTab">
          <div class="overflow-x-auto">
            <!-- @vue-ignore -->
            <TabsList aria-label="Radio relay sections" class="min-w-full w-max">
              <TabsTrigger value="signals" class="min-h-11 px-3 text-xs sm:px-5 sm:text-sm">
                SIGNALS
              </TabsTrigger>
              <TabsTrigger value="holotapes" class="min-h-11 px-3 text-xs sm:px-5 sm:text-sm">
                HOLOTAPES
              </TabsTrigger>
              <TabsTrigger value="raids" class="min-h-11 px-3 text-xs sm:px-5 sm:text-sm">
                RAIDS
                <Badge
                  v-if="envoyStore.raids.length"
                  variant="outline"
                  class="border-theme-primary/40 tabular-nums text-theme-primary"
                >
                  {{ envoyStore.raids.length }}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="inbox" class="min-h-11 px-3 text-xs sm:px-5 sm:text-sm">
                INBOX
                <Badge
                  v-if="envoyStore.pendingIncomingCount"
                  variant="outline"
                  class="border-theme-primary/40 tabular-nums text-theme-primary"
                >
                  {{ envoyStore.pendingIncomingCount }}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="log" class="min-h-11 px-3 text-xs sm:px-5 sm:text-sm">
                LOG
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="holotapes" class="pt-4">
            <HolotapeDeck
              v-if="activeTab === 'holotapes' && envoyStore.stateVaultId === vaultId"
              :initial-target="tapeTarget"
              @find="openTab('signals')"
              :key="`${vaultId}-${auth.sessionGeneration}`"
              :vault-id="vaultId"
              :signals="envoyStore.sortedSignals"
            />
          </TabsContent>

          <!-- Keep the current invitation and search while the player checks other tabs. -->
          <TabsContent value="signals" force-mount v-show="activeTab === 'signals'" class="pt-4">
            <SignalList
              :signals="envoyStore.sortedSignals"
              :raids="envoyStore.raids"
              :vault-id="vaultId"
              :awaiting="envoyStore.awaitingTargets"
              :loading="envoyStore.loading"
              :refreshing="envoyStore.refreshing"
              :busy="envoyStore.acting"
              :initial-number="
                typeof route.query?.vault === 'string' ? route.query.vault : undefined
              "
              :key="`${vaultId}-${auth.sessionGeneration}`"
              @refresh="envoyStore.refresh()"
              @tape="addressTape"
              @hail="openHail"
              @respond="respondFromRoster"
              @propose="openTreaty"
              @declare="openWar"
              @raid="openRaid"
            />
          </TabsContent>

          <TabsContent value="raids" class="pt-4">
            <RaidDefencePreview v-if="envoyStore.stateVaultId === vaultId" :key="vaultId" />
            <RaidList
              :lethal="raidLethal"
              :raids="envoyStore.raids"
              :loading="envoyStore.loading"
              @watch="watchingRaid = $event"
            />
          </TabsContent>

          <TabsContent value="inbox" class="pt-4">
            <FilingInbox
              :filings="envoyStore.pendingIncoming"
              :vault-label="envoyStore.vaultLabel"
              :loading="envoyStore.loading"
              :refreshing="envoyStore.refreshing"
              :busy="envoyStore.acting"
              @respond="openResponse"
            />
          </TabsContent>

          <TabsContent value="log" class="pt-4">
            <EnvoyLog
              :filings="envoyStore.filings"
              :vault-label="envoyStore.vaultLabel"
              :counterparty-of="envoyStore.counterpartyOf"
              :loading="envoyStore.loading"
              :refreshing="envoyStore.refreshing"
            />
          </TabsContent>
        </Tabs>
      </template>
    </div>

    <EnvoyDispatchDialog
      :offer="hailOffer"
      :open="hailTarget !== null"
      :signal="hailTarget"
      :busy="envoyStore.acting"
      :error="envoyStore.actionError"
      @update:open="closeHail"
      @confirm="confirmHail"
    />

    <EnvoyDispatchDialog
      :offer="treatyOffer"
      :open="treatyTarget !== null"
      :signal="treatyTarget?.signal ?? null"
      :busy="envoyStore.acting"
      :error="envoyStore.actionError"
      @update:open="closeTreaty"
      @confirm="confirmTreaty"
    />

    <TerminalConfirmation
      :open="responseTarget !== null"
      :title="responseTitle"
      :message="responseMessage"
      :confirm-label="responseTarget?.accept ? 'ACCEPT' : 'REFUSE'"
      :error="envoyStore.actionError"
      @confirm="confirmResponse"
      @cancel="responseTarget = null"
    />

    <RaidFightViewer
      :open="watchingRaid !== null"
      :raid="watchingRaid"
      :lethal="raidLethal"
      @update:open="watchingRaid = null"
    />

    <RaidDialog
      :open="raidTarget !== null"
      :signal="raidTarget"
      :guard-report="envoyStore.guardReport"
      :roster="raidRoster"
      :party-loading="raidPartyLoading"
      :duration-minutes="envoyStore.config?.raid_duration_minutes ?? 30"
      :max-party="envoyStore.config?.raid_party_max ?? 3"
      :busy="envoyStore.acting"
      :error="envoyStore.actionError"
      :lethal="raidLethal ?? true"
      :loot="raidLootTerms(envoyStore.config)"
      @update:open="closeRaid"
      @confirm="confirmRaid"
    />

    <!-- Kept last: the response dialog owns the shared confirmation slot in the roster flow. -->
    <TerminalConfirmation
      :open="warTarget !== null"
      title="DECLARE WAR"
      :message="warMessage"
      confirm-label="DECLARE"
      :error="envoyStore.actionError"
      @confirm="confirmWar"
      @cancel="warTarget = null"
    />
  </VaultPageShell>
</template>
