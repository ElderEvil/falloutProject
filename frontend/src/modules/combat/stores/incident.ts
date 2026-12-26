import { defineStore } from 'pinia'
import { ref, computed, watch, shallowReactive, onScopeDispose } from 'vue'
import { useDocumentVisibility } from '@vueuse/core'
import { useNotificationFeedbackStore } from '@/modules/vault/stores/notificationFeedback'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { incidentApi } from '../api/incident'
import { getVaultRoster } from '@/modules/dwellers/composables/useVaultRoster'
import { IncidentStatus, getIncidentSound, getIncidentParticipants } from '../models/incident'
import type {
  Incident,
  IncidentAftermath,
  IncidentListResponse,
  IncidentLootItem,
  IncidentOutcome,
  IncidentTeamMember,
} from '../models/incident'
import { notifyErrorOnce, handleStoreError } from '@/core/utils/errorHandler'
import { getErrorStatus } from '@/core/types/utils'
import { useToast } from '@/core/composables/useToast'
import { humanize } from '@/core/utils/format'
import { audioManager } from '@/core/audio/audioManager'
import { useSse } from '@/core/composables/useEventStream'
import { getDwellerDisplayName } from '@/modules/dwellers/models/dweller'
import { useVaultStore, invalidateVaultProjections } from '@/modules/vault/stores/vault'
import { usePolling } from '@/core/composables/usePolling'

export const useIncidentStore = defineStore('incident', () => {
  const incidents = ref<Map<string, Incident>>(new Map())
  const activeIncidentIds = ref<string[]>([])
  const aftermaths = ref<Map<string, IncidentAftermath>>(new Map())
  const incidentTeams = ref<Map<string, IncidentTeamMember[]>>(new Map())
  const isPolling = ref(false)
  const sseConnected = ref(false)
  let sseInstance: ReturnType<typeof useSse> | null = null
  let stopSseWatches: (() => void) | null = null
  let incidentPolling: ReturnType<typeof usePolling> | null = null
  let stopPollingCadenceWatch: (() => void) | null = null
  let pendingStartPolling: ReturnType<typeof usePolling> | null = null
  let pollingVaultId: string | null = null
  const announcedResolutions = new Set<string>()
  const announcedIncidentSounds = new Set<string>()
  const seenEventMarkers = new Map<string, { count: number; lastId: string | undefined }>()
  let listRequestOrder = 0
  let appliedListOrder = 0
  let detailRequestOrder = 0
  let contextGeneration = 0
  const appliedDetailOrders = new Map<string, number>()

  const { success: showSuccess, error: showError, warning: showWarning } = useToast()

  // Computed
  const activeIncidents = computed(() => {
    return activeIncidentIds.value
      .map((id) => incidents.value.get(id))
      .filter((inc): inc is Incident => inc !== undefined)
  })

  type Surface = 'grid' | 'window'
  const players = new Map<string, Surface>()
  type Ending = {
    surface: Surface
    timer: ReturnType<typeof setTimeout>
    announce?: () => void
    notify?: () => void
  }
  const endings = shallowReactive(new Map<string, Ending>())
  const visibility = useDocumentVisibility()
  const hasActiveIncidents = computed(() => activeIncidentIds.value.length > 0 || endings.size > 0)
  const playbackOwner = (id: string) => endings.get(id)?.surface

  function finishPlayback(id: string, discard = false) {
    const ending = endings.get(id)
    if (!ending) return
    clearTimeout(ending.timer)
    endings.delete(id)
    if (discard) return
    ending.announce?.()
    ending.notify?.()
  }

  function registerPlayback(id: string, surface: Surface) {
    players.set(id, surface)
    return () => {
      if (players.get(id) !== surface) return
      players.delete(id)
      if (playbackOwner(id) === surface) finishPlayback(id)
    }
  }

  function holdPlayback(id: string) {
    const surface = players.get(id)
    if (!surface || visibility.value === 'hidden' || endings.has(id)) return
    // Allow the playback queue's 6 s ceiling plus journal latency and a final fall.
    endings.set(id, { surface, timer: setTimeout(() => finishPlayback(id), 8000) })
  }

  function releaseAll(discard = false) {
    for (const id of endings.keys()) finishPlayback(id, discard)
  }
  watch(
    visibility,
    (state) => {
      if (state === 'hidden') releaseAll()
    },
    { flush: 'sync' }
  )
  const vault = useVaultStore()
  watch(
    () => vault.currentVaultId,
    (id, previous) => {
      if (previous && (!id || id !== pollingVaultId)) stopPolling(true)
    },
    { flush: 'sync' }
  )
  const auth = useAuthStore()
  watch(() => auth.sessionGeneration, clearIncidents, { flush: 'sync' })
  onScopeDispose(() => releaseAll(true))

  watch(hasActiveIncidents, (active) => {
    if (active) {
      audioManager.startAlarmLoop()
      audioManager.duckMusic()
    } else {
      audioManager.stopAlarmLoop()
      audioManager.restoreMusic()
    }
  })

  const incidentCountByVault = computed(() => {
    const counts: Record<string, number> = {}
    activeIncidents.value.forEach((inc) => {
      counts[inc.vault_id] = (counts[inc.vault_id] || 0) + 1
    })
    return counts
  })

  const aftermathForRoom = (roomId: string): IncidentAftermath | undefined =>
    aftermaths.value.get(roomId)

  const clearAftermath = (roomId: string): void => {
    aftermaths.value.delete(roomId)
    // The helpers went back to their own rooms when the fight ended.
    const { activeVaultId } = useVaultStore()
    if (activeVaultId) refreshDwellers(activeVaultId)
  }

  // The rolling journal contains separate hit, assignment and reward entries.
  const recordedRounds = (incident: Incident) =>
    incident.events.filter((event) => event.kind === 'turn').length

  const recordAftermath = (
    incident: Incident,
    outcome: IncidentOutcome,
    capsEarned: number,
    experienceEarned: number,
    sceneLoading: boolean
  ): void => {
    aftermaths.value.set(incident.room_id, {
      incidentId: incident.id,
      roomId: incident.room_id,
      type: incident.type,
      roomName: incident.room_name,
      outcome,
      capsEarned,
      experienceEarned,
      loot: incident.loot,
      unclaimed: incident.unclaimed_loot ?? [],
      enemiesDefeated: incident.enemies_defeated,
      damageDealt: incident.damage_dealt,
      rounds: recordedRounds(incident),
      helperIds: getIncidentTeam(incident.id)
        .filter((member) => ['assigned', 'dispatched'].includes(member.status))
        .map((member) => member.dweller_id),
      scene: incident,
      sceneLoading,
    })
  }

  const findAftermath = (incidentId: string): IncidentAftermath | undefined =>
    [...aftermaths.value.values()].find((entry) => entry.incidentId === incidentId)

  type Result = Exclude<IncidentOutcome, 'unknown'>

  function announce(outcome: Result, caps: number, xp: number, incident?: Incident) {
    audioManager.play(outcome === 'victory' ? 'incidentVictory' : 'incidentDefeat', 'sfx')
    if (outcome === 'defeat') {
      showError(
        incident
          ? `Incident lost — ${incident.type.replace(/_/g, ' ')} overran ${incident.room_name ?? 'the vault'}.`
          : 'Incident lost — the threat was not contained.'
      )
    } else {
      showSuccess(
        caps > 0
          ? `Incident victory — recovered ${caps} caps.`
          : xp > 0
            ? `Incident victory — responders earned ${xp} XP.`
            : 'Incident resolved — responders earned experience.'
      )
    }
  }

  function resolveIncident(
    id: string,
    outcome: IncidentOutcome,
    caps = 0,
    xp = 0,
    final?: Incident
  ) {
    const entry = findAftermath(id)
    if (entry?.outcome === 'unknown' && outcome !== 'unknown') {
      entry.outcome = outcome
      entry.capsEarned = caps
      entry.experienceEarned = xp
    }
    if (announcedResolutions.has(id)) return
    const incident = final ?? incidents.value.get(id)
    if (incident) {
      holdPlayback(id)
      recordAftermath(incident, outcome, caps, xp, !final)
      incidents.value.delete(id)
      if (!final) void refreshAftermathOverflow(incident.vault_id, id)
    }
    activeIncidentIds.value = activeIncidentIds.value.filter((active) => active !== id)
    appliedDetailOrders.delete(id)
    incidentTeams.value.delete(id)
    if (outcome === 'unknown') return
    announcedResolutions.add(id)
    const deliver = () => {
      const run = () => announce(outcome, caps, xp, incident ?? entry?.scene)
      // Visible fights keep their exact completion beat. Off-page results
      // arrive in the same bursts as the rest of the notification stream.
      if (visibility.value === 'hidden' || (!incident && !entry)) {
        useNotificationFeedbackStore().enqueue({ incidentId: id, priority: true, run })
      } else run()
    }
    const ending = endings.get(id)
    if (ending) ending.announce = deliver
    else deliver()
  }

  function observeResult(
    id: string,
    outcome: Result,
    caps: number,
    xp: number,
    liveVaultId?: string | null
  ) {
    // Only replay a historical inbox result for a fight still being tracked.
    if (liveVaultId && vault.currentVaultId && liveVaultId !== vault.currentVaultId)
      return announcedResolutions.has(id)
    if (
      liveVaultId ||
      activeIncidentIds.value.includes(id) ||
      findAftermath(id)?.outcome === 'unknown'
    ) {
      resolveIncident(id, outcome, caps, xp)
      return true
    }
    return false
  }

  function afterPlayback(id: string, notify: () => void) {
    const ending = endings.get(id)
    if (ending) ending.notify = notify
    else notify()
  }

  const applyOverflow = (incidentId: string, unclaimed: IncidentLootItem[]): void => {
    const entry = findAftermath(incidentId)
    if (entry) entry.unclaimed = unclaimed
  }

  // A missing list entry is provisional until the journal confirms a result.
  function restoreLiveFight(id: string, status: IncidentStatus, detail?: Incident) {
    if (status !== IncidentStatus.ACTIVE && status !== IncidentStatus.SPREADING) return
    const entry = findAftermath(id)
    if (entry?.outcome !== 'unknown') return
    const live = detail ?? entry.scene
    if (!live) return
    finishPlayback(id, true)
    clearAftermath(entry.roomId)
    announcedResolutions.delete(id)
    incidents.value.set(id, live)
    if (!activeIncidentIds.value.includes(id)) activeIncidentIds.value.push(id)
  }

  // The resolution frame carries no held loot, and the cached incident predates the
  // grant, so the aftermath reloads the resolved incident to learn what was held.
  const outcomeForStatus = (status: IncidentStatus): Exclude<IncidentOutcome, 'unknown'> | null => {
    if (status === IncidentStatus.RESOLVED) return 'victory'
    if (status === IncidentStatus.FAILED) return 'defeat'
    return null
  }

  const refreshAftermathOverflow = async (vaultId: string, incidentId: string): Promise<void> => {
    const entry = findAftermath(incidentId)
    if (!entry) return
    const generation = contextGeneration
    try {
      const incident = await incidentApi.getIncident(vaultId, incidentId)
      // A vault switch keeps the report. Account changes and dismissed reports invalidate it.
      if (findAftermath(incidentId) !== entry) return
      if (entry.outcome === 'unknown' && !outcomeForStatus(incident.status)) {
        if (generation === contextGeneration)
          restoreLiveFight(incidentId, incident.status, incident)
        return
      }
      const there = aftermaths.value.get(incident.room_id)
      if (
        entry.roomId !== incident.room_id &&
        !(there?.scene && there.scene.start_time > incident.start_time)
      ) {
        // The fight moved on just before it ended.
        aftermaths.value.delete(entry.roomId)
        entry.roomId = incident.room_id
        entry.roomName = incident.room_name
        aftermaths.value.set(incident.room_id, entry)
      }
      entry.scene = incident
      entry.unclaimed = incident.unclaimed_loot ?? []
      entry.loot = incident.loot
      entry.enemiesDefeated = incident.enemies_defeated
      entry.damageDealt = incident.damage_dealt
      entry.rounds = recordedRounds(incident)
      entry.experienceEarned = incident.loot?.experience ?? entry.experienceEarned
      // A resolution frame that never arrived leaves the outcome unknown, but the record still knows it.
      const settled = outcomeForStatus(incident.status)
      if (entry.outcome === 'unknown' && settled) {
        resolveIncident(incidentId, settled, incident.loot?.caps, incident.loot?.experience)
      }
    } catch (error) {
      handleStoreError(error, 'Failed to load held incident loot')
    } finally {
      entry.sceneLoading = false
    }
  }

  async function takeOverflow(vaultId: string, incidentId: string, index: number): Promise<void> {
    try {
      const response = await incidentApi.takeOverflow(vaultId, incidentId, index)
      applyOverflow(incidentId, response.unclaimed_loot)
      // The loot lands in storage: its item list, used space and supplies moved.
      void invalidateVaultProjections(vaultId)
      showSuccess('Held loot stored.')
    } catch (error) {
      handleStoreError(error, 'Failed to store held incident loot', false)
      const status = getErrorStatus(error)
      notifyErrorOnce(
        error,
        status === 409
          ? 'Storage is full — sell the item or free a slot.'
          : 'Could not store the held item.'
      )
    }
  }

  async function sellOverflow(vaultId: string, incidentId: string, index: number): Promise<void> {
    try {
      const response = await incidentApi.sellOverflow(vaultId, incidentId, index)
      applyOverflow(incidentId, response.unclaimed_loot)
      // Caps and the storage slot both changed; the vault card and /storage agree.
      void invalidateVaultProjections(vaultId)
      showSuccess(`Sold for ${response.caps_granted} caps.`)
    } catch (error) {
      handleStoreError(error, 'Failed to sell held incident loot')
    }
  }

  // Actions
  async function fetchIncidents(
    vaultId: string,
    token: string,
    propagateError = false
  ): Promise<void> {
    const request = contextGeneration
    const order = ++listRequestOrder
    try {
      const response: IncidentListResponse = await incidentApi.getActiveIncidents(vaultId)
      if (request !== contextGeneration) return

      if (!response || !response.incidents || !Array.isArray(response.incidents)) {
        // An unconfirmed list is not a confirmed empty vault; fail closed.
        throw new Error('Malformed incident list response')
      }

      // An older list may omit a fight already seen by a newer poll.
      if (order < appliedListOrder) return
      appliedListOrder = order
      for (const { id, status } of response.incidents) restoreLiveFight(id, status)

      const stillActive = (id: string) => !announcedResolutions.has(id) && !findAftermath(id)
      const newIds = response.incidents.map((inc) => inc.id).filter(stillActive)
      const previousIds = [...activeIncidentIds.value]

      // A resolution the SSE stream never delivered: the incident is simply gone
      // from the list. The list payload carries no outcome, so record what happened
      // without claiming a result we cannot know.
      previousIds
        .filter((id) => !newIds.includes(id))
        .forEach((id) => resolveIncident(id, 'unknown'))

      // Check for new incidents (spawn notifications)
      const spawned = newIds.filter((id) => !previousIds.includes(id))
      if (spawned.length > 0) {
        spawned.forEach((id) => {
          const incident = response.incidents.find((inc) => inc.id === id)
          if (incident) {
            showError(`Incident Alert! ${incident.type.replace('_', ' ').toUpperCase()} in vault!`)
            if (!announcedIncidentSounds.has(id)) {
              announcedIncidentSounds.add(id)
              audioManager.play(getIncidentSound(incident.type), 'sfx')
            }
          }
        })
      }

      // Publish before awaiting the roster so a later list or journal wins.
      activeIncidentIds.value = newIds

      // Fetch the designated responder team for newly spawned incidents and for
      // active incidents whose roster never loaded — a transient failure must
      // not leave the roster missing forever. A cached entry (even an empty
      // roster) is a successful load and is not refetched on every poll.
      const teamNeedsLoad = newIds.filter((id) => !incidentTeams.value.has(id))
      await Promise.all(teamNeedsLoad.map((id) => fetchIncidentTeam(vaultId, id)))
      if (request !== contextGeneration) return

      // Fetch full details for each incident; one failed detail must not discard the confirmed list.
      await Promise.all(
        newIds.filter(stillActive).map(async (id) => {
          try {
            const requestOrder = ++detailRequestOrder
            const incident = await incidentApi.getIncident(vaultId, id)
            // The stream may have closed it while this was in flight.
            if (request !== contextGeneration || !stillActive(id)) return
            // Overlapping polls can resolve out of order; the newer request wins so
            // an older full window cannot replay the hit or lower the marker.
            if (requestOrder < (appliedDetailOrders.get(id) ?? 0)) return
            const settled = outcomeForStatus(incident.status)
            if (settled) {
              resolveIncident(id, settled, incident.loot?.caps, incident.loot?.experience, incident)
              return
            }
            appliedDetailOrders.set(id, requestOrder)
            const previous = seenEventMarkers.get(id)
            const count = incident.events.length
            const lastEvent = incident.events.at(-1)
            const lastId = lastEvent?.id
            const lastIsCombat =
              lastEvent !== undefined && ['hit', 'round', 'containment'].includes(lastEvent.kind)
            // The journal only grows until it reaches the 40-line window, so a
            // shorter page is a stale snapshot and must not replace the store.
            if (previous && count < previous.count) return
            if (!previous) {
              seenEventMarkers.set(id, { count, lastId })
            } else if (lastId !== previous.lastId) {
              // The journal is a rolling window, so a saturated page still has to
              // sound when a combat line enters; an assignment or resolution must not.
              // Structured attacks sound at impact in the visible scene.
              if (lastIsCombat && !incident.events.some((event) => event.action))
                audioManager.play('incidentHit', 'sfx')
              seenEventMarkers.set(id, { count, lastId })
            }
            const roomBefore = incidents.value.get(id)?.room_id
            incidents.value.set(id, incident)
            if (roomBefore && roomBefore !== incident.room_id) {
              // The group moved rooms and took its helpers along.
              showWarning(`${humanize(incident.type)} moved on to ${incident.room_name}.`)
              refreshDwellers(vaultId)
            }
          } catch (error) {
            handleStoreError(error, 'Failed to refresh incident details')
          }
        })
      )
    } catch (error) {
      // Fail closed: a transient failure must not make a live incident vanish.
      if (propagateError) throw error
      handleStoreError(error, 'Failed to fetch incidents')
    }
  }

  const getIncidentTeam = (incidentId: string): IncidentTeamMember[] =>
    incidentTeams.value.get(incidentId) ?? []

  const hasLoadedIncidentTeam = (incidentId: string): boolean => incidentTeams.value.has(incidentId)

  const roster = computed(getVaultRoster)
  const totalResponderCount = computed(() =>
    activeIncidentIds.value.reduce((total, id) => {
      const incident = incidents.value.get(id)
      const team = getIncidentTeam(id)
      return (
        total +
        (incident
          ? getIncidentParticipants(incident.room_id, roster.value, team).length
          : team.length)
      )
    }, 0)
  )

  async function fetchIncidentTeam(vaultId: string, incidentId: string): Promise<void> {
    const generation = contextGeneration
    try {
      const team = await incidentApi.getIncidentTeam(vaultId, incidentId)
      if (generation !== contextGeneration) return
      incidentTeams.value.set(incidentId, team)
    } catch (error) {
      handleStoreError(error, 'Failed to load incident team')
    }
  }

  async function assignResponders(
    vaultId: string,
    incidentId: string,
    dwellerIds: string[],
    token: string
  ): Promise<void> {
    try {
      const { useDwellerFilterStore } = await import('@/modules/dwellers/stores/dwellerFilter')
      const filterStore = useDwellerFilterStore()
      const result = await incidentApi.assignResponders(vaultId, incidentId, dwellerIds)
      await fetchIncidents(vaultId, token)
      await fetchIncidentTeam(vaultId, incidentId)
      await filterStore.refreshDwellerProjections(vaultId)
      const assignedIds = new Set(result.assigned_dweller_ids)
      const skippedIds = dwellerIds.filter((id) => !assignedIds.has(id))
      if (skippedIds.length) {
        const names = skippedIds.map((id) => {
          const dweller = filterStore.dwellers.find((entry) => entry.id === id)
          return dweller ? getDwellerDisplayName(dweller) : 'Unknown responder'
        })
        showWarning(
          `${assignedIds.size} of ${dwellerIds.length} responders assigned. Already defending: ${names.join(', ')}.`
        )
      } else {
        showSuccess('Responders assigned. They will fight on the next vault round.')
      }
    } catch (err) {
      handleStoreError(err, 'Failed to assign incident responders')
      throw err
    }
  }

  function watchPendingIncident(vaultId: string, incidentId: string, token: string): void {
    if (pollingVaultId !== vaultId) return
    pendingStartPolling?.stop()
    const expiresAt = Date.now() + 30000
    pendingStartPolling = usePolling(
      async () => {
        if (Date.now() >= expiresAt) {
          pendingStartPolling?.stop()
          return
        }
        await fetchIncidents(vaultId, token, true)
        if (activeIncidentIds.value.includes(incidentId)) pendingStartPolling?.stop()
      },
      { interval: 1000, immediate: false }
    )
    pendingStartPolling.resume()
  }

  function startIncidentPolling(vaultId: string, token: string, intervalMs: number): void {
    stopPollingCadenceWatch?.()
    const schedule = () => {
      incidentPolling?.stop()
      incidentPolling = usePolling(
        async () => {
          // SSE carries lifecycle changes, not rounds; active combat needs faster refreshes.
          if (!sseConnected.value || hasActiveIncidents.value) {
            await fetchIncidents(vaultId, token, true)
          }
        },
        {
          interval: hasActiveIncidents.value ? Math.min(intervalMs, 2000) : intervalMs,
          immediate: false,
        }
      )
      incidentPolling.resume()
    }
    stopPollingCadenceWatch = watch(hasActiveIncidents, schedule)
    schedule()
  }

  function refreshDwellers(vaultId: string): void {
    void import('@/modules/dwellers/stores/dwellerFilter')
      .then(({ useDwellerFilterStore }) => {
        const currentVaultId = useVaultStore().activeVaultId
        if (currentVaultId && currentVaultId !== vaultId) return
        return useDwellerFilterStore().refreshDwellerProjections(vaultId)
      })
      .catch((error: unknown) => {
        handleStoreError(error, 'Failed to refresh dwellers after an incident moved them', false)
      })
  }

  function startSseSubscription(vaultId: string, token: string): void {
    stopSseSubscription()

    const apiBase = import.meta.env.VITE_API_BASE_URL ?? ''
    sseInstance = useSse(`${apiBase}/api/v1/stream/incidents/${vaultId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    void sseInstance.start()

    const stopEventWatch = watch(
      () => sseInstance?.event.value,
      (evt) => {
        if (!evt || evt.event !== 'incident') return
        const data = evt.data as Record<string, unknown> | undefined
        if (!data || typeof data.type !== 'string') return

        switch (data.type) {
          case 'incident_spawned':
            if (data.is_paused === true) {
              void useVaultStore()
                .fetchGameState(vaultId)
                .catch((error) => {
                  handleStoreError(error, 'Failed to refresh automatic pause state')
                })
            }
            sseConnected.value = true
            refreshDwellers(vaultId)
            void fetchIncidents(vaultId, token)
            break

          case 'incident_resolved': {
            const resolvedId = data.incident_id as string | undefined
            const outcome = data.success === true ? 'victory' : 'defeat'
            const caps = Number(data.caps_earned ?? 0)
            const xp = Number(data.experience_earned ?? 0)
            if (resolvedId) resolveIncident(resolvedId, outcome, caps, xp)
            else announce(outcome, caps, xp)
            break
          }

          case 'incident_spreading':
            void fetchIncidents(vaultId, token)
            break
        }
      }
    )

    // The stream carries spawn, spread and resolution — never a round — so the
    // interval keeps ticking for as long as the vault is polled and the refresh
    // itself decides whether a fetch is needed. Pausing it here would freeze any
    // open overlay on its first fetch.
    const stopStatusWatch = watch(
      () => sseInstance?.status.value,
      (status) => {
        sseConnected.value = status === 'open'
      }
    )
    stopSseWatches = () => {
      stopEventWatch()
      stopStatusWatch()
    }
  }

  function stopSseSubscription(): void {
    stopSseWatches?.()
    stopSseWatches = null
    if (sseInstance) {
      sseInstance.stopReconnect()
      sseInstance.close()
      sseInstance = null
    }
    sseConnected.value = false
  }

  function startPolling(vaultId: string, token: string, intervalMs: number = 10000): void {
    contextGeneration += 1
    if (isPolling.value) {
      stopPolling(pollingVaultId !== vaultId)
    }

    isPolling.value = true
    pollingVaultId = vaultId

    void fetchIncidents(vaultId, token)
    if (token) {
      startSseSubscription(vaultId, token)
    }
    startIncidentPolling(vaultId, token, intervalMs)
  }

  function stopPolling(discard = false): void {
    releaseAll(discard)
    if (discard) {
      players.clear()
      // A poll may still be waiting for the journal to learn the result.
      // Let it finish the report without announcing it in another vault.
      for (const report of aftermaths.value.values()) {
        if (report.outcome === 'unknown') announcedResolutions.add(report.incidentId)
      }
    }
    contextGeneration += 1
    pendingStartPolling?.stop()
    pendingStartPolling = null
    pollingVaultId = null
    stopPollingCadenceWatch?.()
    stopPollingCadenceWatch = null
    stopSseSubscription()
    incidentPolling?.stop()
    incidentPolling = null
    isPolling.value = false
    // Clearing the active set unwinds the alarm and music through the watcher.
    activeIncidentIds.value = []
    seenEventMarkers.clear()
    appliedDetailOrders.clear()
  }

  function clearIncidents(): void {
    stopPolling(true)
    announcedResolutions.clear()
    incidents.value.clear()
    aftermaths.value.clear()
    incidentTeams.value.clear()
    announcedIncidentSounds.clear()
  }

  function getIncidentById(id: string): Incident | undefined {
    return incidents.value.get(id)
  }

  async function spawnDebugIncident(
    vaultId: string,
    token: string,
    incidentType?: string
  ): Promise<void> {
    try {
      const result = await incidentApi.spawnIncident(vaultId, incidentType)

      // Show success notification
      showSuccess(
        `Incident Spawned: ${result.type.replace(/_/g, ' ')} (Difficulty: ${result.difficulty})`
      )

      // Immediately fetch updated incidents
      await fetchIncidents(vaultId, token)
    } catch (err: unknown) {
      handleStoreError(err, 'Failed to spawn incident')

      throw err
    }
  }

  return {
    // State
    incidents,
    activeIncidentIds,
    aftermaths,
    incidentTeams,
    isPolling,

    // Computed
    activeIncidents,
    hasActiveIncidents,
    incidentCountByVault,
    totalResponderCount,

    // Actions
    registerPlayback,
    finishPlayback,
    playbackOwner,
    observeResult,
    afterPlayback,
    fetchIncidents,
    watchPendingIncident,
    assignResponders,
    fetchIncidentTeam,
    getIncidentTeam,
    hasLoadedIncidentTeam,
    startPolling,
    stopPolling,
    clearIncidents,
    getIncidentById,
    aftermathForRoom,
    clearAftermath,
    takeOverflow,
    sellOverflow,
    spawnDebugIncident,
  }
})
