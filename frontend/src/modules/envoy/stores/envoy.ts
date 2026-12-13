import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { usePolling } from '@/core/composables/usePolling'
import { useToast } from '@/core/composables/useToast'
import { handleStoreError } from '@/core/utils/errorHandler'
import {
  guardEstimate,
  raidLootLabel,
  type EnvoyConfig,
  type RaidDefence,
  type EnvoyFiling,
  type EnvoySignal,
  type GuardReport,
  type Raid,
  type TreatyKind,
} from '../models/envoy'
import { envoyService } from '../services/envoyService'

/** One band sweep every 30 s; the store is the only poll owner for the terminal. */
const POLL_INTERVAL_MS = 30_000

/** Kinds this terminal can file and wait on; 2b's demand/embargo never appear here. */
const AWAITED_KINDS: ReadonlySet<string> = new Set(['HAIL', 'ACCORD', 'COMPACT', 'CEASEFIRE'])

/** FastAPI failures arrive as `ApiError`; a mocked service may carry only a status. */
function errorStatus(error: unknown): number | null {
  if (typeof error === 'object' && error !== null) {
    const status = (error as { status?: unknown }).status
    if (typeof status === 'number') return status
  }
  return null
}

/** When this pair last filed or answered anything; 0 for a vault never in touch. */
function lastHeard(signal: EnvoySignal): number {
  return signal.last_activity ? Date.parse(signal.last_activity) : 0
}

/** A hail waiting on you first, then whoever was last heard from, then the reachable, then the near. */
function rank(signal: EnvoySignal): number {
  return signal.incoming_hail ? 0 : 1
}

function compareSignals(first: EnvoySignal, second: EnvoySignal): number {
  const byRank = rank(first) - rank(second)
  if (byRank !== 0) return byRank
  // Activity outranks distance: an ally you traded with this morning sits above a nearer stranger.
  const byActivity = lastHeard(second) - lastHeard(first)
  if (byActivity !== 0) return byActivity
  const byReach = Number(!first.can_hail) - Number(!second.can_hail)
  if (byReach !== 0) return byReach
  const firstDistance = first.distance ?? Number.POSITIVE_INFINITY
  const secondDistance = second.distance ?? Number.POSITIVE_INFINITY
  if (firstDistance !== secondDistance) return firstDistance - secondDistance
  return first.number - second.number
}

export const useEnvoyStore = defineStore('envoy', () => {
  const defence = ref<RaidDefence | null>(null)
  const defenceLoading = ref(false)
  const defenceError = ref<string | null>(null)
  let defenceVersion = 0
  const signals = ref<EnvoySignal[]>([])
  const filings = ref<EnvoyFiling[]>([])
  const config = ref<EnvoyConfig | null>(null)
  /** This vault's raids in both directions; due raids settle when the list is read. */
  const raids = ref<Raid[]>([])
  const travelling = computed(() => raids.value.filter((raid) => raid.status === 'TRAVELLING'))
  let travelOnly = false
  const guardReport = ref<GuardReport | null>(null)
  let reportVersion = 0
  const loading = ref(false)
  const refreshing = ref(false)
  const acting = ref(false)
  const errorMessage = ref<string | null>(null)
  const actionError = ref<string | null>(null)
  /** HTTP status behind actionError; 409 is how the server reports a stale offer. */
  const actionErrorStatus = ref<number | null>(null)
  /** Vault the state above belongs to; guards delayed reads after a switch. */
  const stateVaultId = ref<string | null>(null)
  let loadVersion = 0
  /** Bumped by every committed hail/answer; a sweep that started earlier loses. */
  let logRevision = 0
  /** Bumped by stop(); a start() still awaiting its first load must not poll again. */
  let lifecycle = 0
  /** Set when a sweep is asked for while another one runs; drained in its finally. */
  let sweepQueued = false

  const sortedSignals = computed(() => [...signals.value].sort(compareSignals))

  const pendingIncoming = computed(() =>
    filings.value.filter((filing) => filing.incoming && filing.status === 'PENDING')
  )

  const pendingIncomingCount = computed(() => pendingIncoming.value.length)

  const awaitingTargets = computed(
    () =>
      new Set(
        filings.value
          .filter(
            (filing) =>
              !filing.incoming && filing.status === 'PENDING' && AWAITED_KINDS.has(filing.kind)
          )
          .map((filing) => filing.to_vault_id)
      )
  )

  const vaultNumbers = computed(() => {
    const numbers: Record<string, number> = {}
    for (const signal of signals.value) numbers[signal.vault_id] = signal.number
    return numbers
  })

  function vaultLabel(vaultId: string): string {
    const number = vaultNumbers.value[vaultId]
    return number ? `VAULT ${number}` : `VAULT ${vaultId.slice(0, 8).toUpperCase()}`
  }

  function pendingFilingFrom(vaultId: string): EnvoyFiling | null {
    return (
      filings.value.find(
        (filing) =>
          filing.incoming &&
          filing.status === 'PENDING' &&
          filing.kind === 'HAIL' &&
          filing.from_vault_id === vaultId
      ) ?? null
    )
  }

  function counterpartyOf(filing: EnvoyFiling): string {
    return filing.incoming ? filing.from_vault_id : filing.to_vault_id
  }

  async function loadDefence(): Promise<void> {
    const vaultId = stateVaultId.value
    if (!vaultId) return
    const version = ++defenceVersion
    defenceLoading.value = true
    defenceError.value = null
    try {
      const preview = await envoyService.defence(vaultId)
      if (version === defenceVersion) defence.value = preview
    } catch (error) {
      if (version === defenceVersion) {
        defenceError.value = handleStoreError(error, 'Failed to check vault defence', false)
      }
    } finally {
      if (version === defenceVersion) defenceLoading.value = false
    }
  }

  function clear(): void {
    defenceVersion += 1
    defence.value = null
    defenceLoading.value = false
    defenceError.value = null
    signals.value = []
    filings.value = []
    config.value = null
    raids.value = []
    reportVersion++
    guardReport.value = null
    errorMessage.value = null
    actionError.value = null
    actionErrorStatus.value = null
    stateVaultId.value = null
  }

  function clearActionError(): void {
    actionError.value = null
    actionErrorStatus.value = null
  }

  /** Record a failed action against this generation only; a stale one writes nothing. */
  function failAction(error: unknown, context: string, version: number): false {
    if (version === loadVersion) {
      actionError.value = handleStoreError(error, context, false)
      actionErrorStatus.value = errorStatus(error)
    }
    return false
  }

  async function load(vaultId: string): Promise<boolean> {
    const version = ++loadVersion
    // The previous action's guard is now stale, so only this reset can clear it.
    acting.value = false
    sweepQueued = false
    refreshing.value = false
    loading.value = true
    errorMessage.value = null
    actionError.value = null
    actionErrorStatus.value = null
    if (stateVaultId.value !== vaultId) clear()
    try {
      const [nextSignals, nextFilings, nextConfig, nextRaids] = await Promise.all([
        envoyService.signals(vaultId),
        envoyService.log(vaultId),
        envoyService.config(vaultId),
        envoyService.raids(vaultId),
      ])
      if (version !== loadVersion) return false
      announceSettled(raids.value, nextRaids)
      signals.value = nextSignals
      filings.value = nextFilings
      config.value = nextConfig
      raids.value = nextRaids
      stateVaultId.value = vaultId
      return true
    } catch (error) {
      if (version === loadVersion)
        errorMessage.value = handleStoreError(error, 'Failed to reach the radio relay', false)
      return false
    } finally {
      if (version === loadVersion) loading.value = false
    }
  }

  // Either SSE or the relay poll may see a result first.
  const announcedRaids = new Set<string>()
  function announceRaid(vaultId: string, raidId: string, message: string): void {
    const key = `${vaultId}:${raidId}`
    if (announcedRaids.has(key)) return
    announcedRaids.add(key)
    useToast().info(message)
  }

  /**
   * A raid that settled between sweeps is a progression event: the bell carries it, but a
   * player watching the relay must also be told without opening the bell.
   */
  function announceSettled(previous: Raid[], next: Raid[]): void {
    const wasInField = new Set(
      previous.filter((raid) => raid.status === 'TRAVELLING').map((raid) => raid.raid_id)
    )
    for (const raid of next) {
      if (raid.status !== 'RESOLVED' || !wasInField.has(raid.raid_id)) continue
      const won = raid.outcome === (raid.incoming ? 'defender' : 'attacker')
      const loot = raidLootLabel(raid)
      const headline = raid.incoming
        ? won
          ? `Defence held against Vault ${raid.target_number}`
          : `Vault ${raid.target_number} raided you`
        : won
          ? `Raid on Vault ${raid.target_number} won`
          : `Raid on Vault ${raid.target_number} lost`
      const vaultId = raid.incoming ? raid.defender_vault_id : raid.attacker_vault_id
      announceRaid(vaultId, raid.raid_id, loot ? `${headline} — ${loot}` : headline)
    }
  }

  // On the atlas and vault overview only fetch the log when a party drops out of transit.
  async function readTravel(vaultId: string, version: number): Promise<Raid[]> {
    const active = await envoyService.activeRaids(vaultId)
    if (version !== loadVersion) return []
    const ids = new Set(active.map((raid) => raid.raid_id))
    return travelling.value.some((raid) => !ids.has(raid.raid_id))
      ? envoyService.raids(vaultId)
      : active
  }

  async function refresh(): Promise<void> {
    const vaultId = stateVaultId.value
    if (!vaultId) return
    // A sweep already running would drop this call's read, so queue one instead of losing it.
    if (refreshing.value || loading.value) {
      sweepQueued = true
      return
    }
    const version = loadVersion
    const revision = logRevision
    refreshing.value = true
    try {
      const [nextSignals, nextFilings, nextRaids] = await Promise.all([
        travelOnly ? null : envoyService.signals(vaultId),
        travelOnly ? null : envoyService.log(vaultId),
        travelOnly ? readTravel(vaultId, version) : envoyService.raids(vaultId),
      ])
      if (version !== loadVersion || revision !== logRevision) return
      announceSettled(raids.value, nextRaids)
      if (nextSignals) signals.value = nextSignals
      if (nextFilings) filings.value = nextFilings
      raids.value = nextRaids
      errorMessage.value = null
    } catch (error) {
      // Keep the last good sweep on screen; the banner names the failure.
      if (version === loadVersion)
        errorMessage.value = handleStoreError(error, 'Failed to refresh the radio relay', false)
    } finally {
      if (version === loadVersion) refreshing.value = false
      if (version === loadVersion && sweepQueued) {
        sweepQueued = false
        void refresh()
      }
    }
  }

  /** A report belongs to one opening of the shared raid sheet, never a background sweep. */
  async function scoutRaid(targetId: string): Promise<void> {
    const vaultId = stateVaultId.value
    if (!vaultId) return
    const version = ++reportVersion
    guardReport.value = { state: 'checking' }
    try {
      const report = await envoyService.scoutRaid(vaultId, targetId)
      if (version !== reportVersion) return
      guardReport.value = { state: 'ready', estimate: guardEstimate(report) }
    } catch (error) {
      if (version !== reportVersion) return
      const status = errorStatus(error)
      const detail = handleStoreError(error, 'Failed to check enemy defences', false)
      let reason = 'Could not reach the scouts. Try again later.'
      if (status === 404) reason = 'No report for this vault yet.'
      if (status === 409) reason = detail
      guardReport.value = { state: 'unavailable', reason }
    }
  }

  async function hail(targetVaultId: string, code?: string): Promise<boolean> {
    const vaultId = stateVaultId.value
    if (!vaultId || acting.value) return false
    const version = loadVersion
    acting.value = true
    clearActionError()
    try {
      const filing = await envoyService.hail(vaultId, targetVaultId, code)
      if (version !== loadVersion) return false
      logRevision += 1
      filings.value = [
        filing,
        ...filings.value.filter((existing) => existing.filing_id !== filing.filing_id),
      ]
      return true
    } catch (error) {
      return failAction(error, 'Failed to transmit the hail', version)
    } finally {
      if (version === loadVersion) acting.value = false
    }
  }

  /** Offer a rung; like a hail nothing moves until the recipient answers. */
  async function fileTreaty(targetVaultId: string, kind: TreatyKind): Promise<boolean> {
    const vaultId = stateVaultId.value
    if (!vaultId || acting.value) return false
    const version = loadVersion
    acting.value = true
    clearActionError()
    try {
      const filing = await envoyService.fileTreaty(vaultId, targetVaultId, kind)
      if (version !== loadVersion) return false
      logRevision += 1
      filings.value = [
        filing,
        ...filings.value.filter((existing) => existing.filing_id !== filing.filing_id),
      ]
      return true
    } catch (error) {
      return failAction(error, `Failed to file the ${kind.toLowerCase()}`, version)
    } finally {
      if (version === loadVersion) acting.value = false
    }
  }

  /** No local write: a declaration is a fact only once the sweep says so. */
  async function declareWar(targetVaultId: string): Promise<boolean> {
    const vaultId = stateVaultId.value
    if (!vaultId || acting.value) return false
    const version = loadVersion
    acting.value = true
    clearActionError()
    try {
      await envoyService.declareWar(vaultId, targetVaultId)
      if (version !== loadVersion) return false
      logRevision += 1
      await refresh()
      // The re-sweep outlives the act: a switch during it makes the toast a lie.
      return version === loadVersion
    } catch (error) {
      return failAction(error, 'Failed to declare war', version)
    } finally {
      if (version === loadVersion) acting.value = false
    }
  }

  /**
   * Send a raid party at a belligerent. The server freezes the defence and the
   * loot, so only the target and the party leave here; nothing settles until the
   * timer runs out.
   */
  async function postRaid(targetVaultId: string, dwellerIds: string[]): Promise<Raid | null> {
    const vaultId = stateVaultId.value
    if (!vaultId || acting.value) return null
    const version = loadVersion
    acting.value = true
    clearActionError()
    try {
      const raid = await envoyService.launchRaid(vaultId, targetVaultId, dwellerIds)
      if (version !== loadVersion) return null
      logRevision += 1
      raids.value = [raid, ...raids.value.filter((existing) => existing.raid_id !== raid.raid_id)]
      // Only the full terminal needs to re-read relations and filings after declaring war.
      if (!travelOnly) await refresh()
      return version === loadVersion ? raid : null
    } catch (error) {
      failAction(error, 'Failed to send the raid', version)
      return null
    } finally {
      if (version === loadVersion) acting.value = false
    }
  }

  async function respond(filingId: string, accept: boolean): Promise<boolean> {
    const vaultId = stateVaultId.value
    if (!vaultId || acting.value) return false
    const version = loadVersion
    acting.value = true
    clearActionError()
    try {
      const answered = await envoyService.respond(vaultId, filingId, accept)
      if (version !== loadVersion) return false
      logRevision += 1
      filings.value = filings.value.map((filing) =>
        filing.filing_id === answered.filing_id ? answered : filing
      )
      // Accepting opens a relation, refusing locks it: the roster owns both flags.
      await refresh()
      // The re-sweep outlives the answer: a switch during it makes the toast a lie.
      return version === loadVersion
    } catch (error) {
      return failAction(error, 'Failed to answer the filing', version)
    } finally {
      if (version === loadVersion) acting.value = false
    }
  }

  const { pause: pausePolling, resume: resumePolling } = usePolling(refresh, {
    interval: POLL_INTERVAL_MS,
    immediate: false,
  })
  pausePolling()

  async function start(vaultId: string, mode: 'terminal' | 'travel' = 'terminal'): Promise<void> {
    const token = ++lifecycle
    travelOnly = mode === 'travel'
    if (travelOnly) {
      loadVersion++
      if (stateVaultId.value !== vaultId) clear()
      stateVaultId.value = vaultId
      loading.value = refreshing.value = acting.value = sweepQueued = false
      await refresh()
    } else {
      await (stateVaultId.value === vaultId && config.value ? refresh() : load(vaultId))
    }
    // stop() ran while that first load was in flight: an unmounted view stays silent.
    if (token !== lifecycle) return
    resumePolling()
  }

  function stop(): void {
    lifecycle += 1
    pausePolling()
  }

  /**
   * The session ended: the next account must never see this book.
   * Both version bumps strand any in-flight load/sweep/action on its guard.
   */
  function clearSession(): void {
    announcedRaids.clear()
    loadVersion += 1
    logRevision += 1
    stop()
    sweepQueued = false
    acting.value = false
    loading.value = false
    refreshing.value = false
    clear()
  }

  return {
    defence,
    defenceError,
    defenceLoading,
    loadDefence,
    signals,
    filings,
    config,
    raids,
    travelling,
    guardReport,
    scoutRaid,
    loading,
    refreshing,
    acting,
    errorMessage,
    actionError,
    actionErrorStatus,
    stateVaultId,
    sortedSignals,
    pendingIncoming,
    pendingIncomingCount,
    awaitingTargets,
    vaultNumbers,
    vaultLabel,
    counterpartyOf,
    pendingFilingFrom,
    clear,
    clearActionError,
    load,
    refresh,
    hail,
    fileTreaty,
    declareWar,
    postRaid,
    respond,
    start,
    stop,
    announceRaid,
    clearSession,
  }
})
