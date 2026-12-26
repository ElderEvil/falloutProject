import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useNotificationInboxStore } from '@/modules/vault/stores/notificationInbox'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { incidentApi } from '@/modules/combat/api/incident'
import axios from '@/core/plugins/axios'
import type {
  IncidentListResponse,
  Incident,
  IncidentTeamMember,
} from '@/modules/combat/models/incident'
import { IncidentType, IncidentStatus } from '@/modules/combat/models/incident'

const invalidateVaultProjections = vi.hoisted(() => vi.fn())

// Keep the real store (the incident store reads activeVaultId) but stub the
// projection refresh so a claim's network reads never land in these fixtures.
vi.mock('@/modules/vault/stores/vault', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/vault/stores/vault')>()
  return { ...actual, invalidateVaultProjections }
})

vi.mock('@/modules/combat/api/incident')
vi.mock('@/core/plugins/axios')
const sseMock = vi.hoisted(() => ({
  instance: null as any,
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  playSound: vi.fn(),
  startAlarm: vi.fn(),
  stopAlarm: vi.fn(),
  duckMusic: vi.fn(),
  restoreMusic: vi.fn(),
  cancelMusicRestore: vi.fn(),
}))

vi.mock('@/core/composables/useEventStream', () => ({ useSse: () => sseMock.instance }))
vi.mock('@/core/composables/useToast', () => ({ useToast: () => sseMock.toast }))
vi.mock('@/core/audio/audioManager', () => ({
  audioManager: {
    play: sseMock.playSound,
    startAlarmLoop: sseMock.startAlarm,
    stopAlarmLoop: sseMock.stopAlarm,
    duckMusic: sseMock.duckMusic,
    restoreMusic: sseMock.restoreMusic,
  },
}))

const listApi = vi.mocked(incidentApi.getActiveIncidents)
const detailApi = vi.mocked(incidentApi.getIncident)
const teamApi = vi.mocked(incidentApi.getIncidentTeam)
const assignApi = vi.mocked(incidentApi.assignResponders)
const spawnApi = vi.mocked(incidentApi.spawnIncident)
const takeApi = vi.mocked(incidentApi.takeOverflow)
const sellApi = vi.mocked(incidentApi.sellOverflow)

type IncidentEvent = Incident['events'][number]
type Store = ReturnType<typeof useIncidentStore>

/** A list summary for the fixture incident; every field is overridable. */
const listItem = (overrides: Partial<IncidentListResponse['incidents'][number]> = {}) => ({
  id: 'incident-1',
  type: IncidentType.RAIDER_ATTACK,
  status: IncidentStatus.ACTIVE,
  room_id: 'room-1',
  room_name: 'Power Generator',
  difficulty: 5,
  start_time: '2025-01-01T00:00:00Z',
  elapsed_time: 60,
  damage_dealt: 10,
  enemies_defeated: 2,
  ...overrides,
})

const mockIncidentList: IncidentListResponse = {
  vault_id: 'vault-1',
  incident_count: 1,
  incidents: [listItem()],
}

/** The detail record: the list summary plus the fields only the detail carries. */
const mockIncident: Incident = {
  ...listItem(),
  vault_id: 'vault-1',
  elapsed_time: 30,
  spread_count: 0,
  rooms_affected: ['room-1'],
  last_spread_time: null,
  loot: null,
  unclaimed_loot: [],
  resolved_at: null,
  duration: 60,
  end_time: null,
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
  family: 'intrusion',
  objective: 'defeat',
  progress: { current: 30, target: 100, label: 'Threat' },
  risk: { kind: 'casualties', rooms_affected: 1 },
  response: { label: 'Send' },
  events: [],
}

const emptyList: IncidentListResponse = { vault_id: 'vault-1', incident_count: 0, incidents: [] }

const teamMember: IncidentTeamMember = {
  id: 'tm-1',
  team_id: 'team-1',
  dweller_id: 'dweller-1',
  slot_number: 1,
  status: 'assigned',
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
}

/** Answer every poll with the active incident and its roster. */
const pollActive = (team?: IncidentTeamMember[]) => {
  listApi.mockResolvedValue(mockIncidentList)
  detailApi.mockResolvedValue(mockIncident)
  if (team) teamApi.mockResolvedValue(team)
}

/** Answer just the next poll with the active incident. */
const pollActiveOnce = () => {
  listApi.mockResolvedValueOnce(mockIncidentList)
  detailApi.mockResolvedValueOnce(mockIncident)
}

/** A full 40-line rolling journal window, optionally ending on a non-combat line. */
const journalWindow = (start: number, lastKind = 'hit'): IncidentEvent[] =>
  Array.from({ length: 40 }, (_, index) => ({
    id: `e${start + index}`,
    kind: index === 39 ? lastKind : 'hit',
    message: `Line ${start + index}`,
    data: null,
  }))

const roundEvent = (id: string, message: string): IncidentEvent => ({
  id,
  kind: 'round',
  message,
  data: null,
})

/** Queue `count` incident-detail requests that stay pending until released. */
function deferDetailResponses(count: number) {
  const resolvers: ((incident: Incident) => void)[] = []
  for (let i = 0; i < count; i += 1) {
    const pending = new Promise<Incident>((resolve) => resolvers.push(resolve))
    detailApi.mockImplementationOnce(() => pending)
  }
  return resolvers
}

/** Answer polls with the active list, then one detail per journal window. */
const queueJournals = (...journals: IncidentEvent[][]) => {
  listApi.mockResolvedValue(mockIncidentList)
  for (const events of journals) detailApi.mockResolvedValueOnce({ ...mockIncident, events })
}

/** An `incident_resolved` frame for the fixture incident. */
const resolvedEvent = (overrides: Record<string, unknown> = {}) => ({
  type: 'incident_resolved',
  incident_id: 'incident-1',
  success: true,
  ...overrides,
})

const resolveVictory = (caps_earned = 50) => resolveViaSse(resolvedEvent({ caps_earned }))
const resolveDefeat = () => resolveViaSse(resolvedEvent({ success: false }))

/** The assignment response the API returns for a given roster. */
const assignment = (ids: string[]) => ({
  incident_id: 'incident-1',
  room_id: 'room-1',
  assigned_dweller_ids: ids,
})

const storeWithIncident = () => {
  const seeded = useIncidentStore()
  seeded.incidents.set('incident-1', mockIncident)
  seeded.activeIncidentIds = ['incident-1']
  return seeded
}

const poll = () => useIncidentStore().fetchIncidents('vault-1', 'token')
const assign = (ids: string[]) =>
  useIncidentStore().assignResponders('vault-1', 'incident-1', ids, 'token')
const hitCue = () => expect(sseMock.playSound).toHaveBeenCalledWith('incidentHit', 'sfx')
const noHitCue = () => expect(sseMock.playSound).not.toHaveBeenCalledWith('incidentHit', 'sfx')
const raiderCues = () => sseMock.playSound.mock.calls.filter(([key]) => key === 'incidentRaider')

/** Answer the next poll with an active incident and fetch it. */
const fetchActive = async () => {
  pollActiveOnce()
  await poll()
}

/** The poll reports the incident gone; `getIncident` supplies the last record. */
const fetchResolved = async (detail: Incident | Error = mockIncident) => {
  listApi.mockResolvedValueOnce(emptyList)
  if (detail instanceof Error) detailApi.mockRejectedValueOnce(detail)
  else detailApi.mockResolvedValueOnce(detail)
  await storeWithIncident().fetchIncidents('vault-1', 'token')
  await flushPromises()
}

const startStream = async (detail: Incident = mockIncident) => {
  const store = storeWithIncident()
  listApi.mockResolvedValueOnce(mockIncidentList)
  detailApi.mockResolvedValueOnce(detail)
  store.startPolling('vault-1', 'token', 10_000)
  await Promise.resolve()
  return store
}

const deliver = async (data: Record<string, unknown>) => {
  sseMock.instance.event.value = { event: 'incident', data }
  await nextTick()
}

const resolveViaSse = async (data: Record<string, unknown>) => {
  // Deliver the frame before the initial poll reaches its bookkeeping, exactly as
  // a live stream would: `announcedResolutions` then filters the stale list.
  const store = storeWithIncident()
  pollActiveOnce()
  store.startPolling('vault-1', 'token', 10_000)
  // Settle the initial poll first: an unresolved roster request would keep the store in its
  // bookkeeping phase and the stale-list filter would never be exercised.
  await flushPromises()
  await deliver(data)
  return store
}

/** Resolve an incident while an in-flight poll still lists it as active. */
const resolveAgainstStalePoll = async (data: Record<string, unknown>) => {
  const store = storeWithIncident()
  let finishPoll!: (list: IncidentListResponse) => void
  listApi.mockImplementationOnce(() => new Promise((resolve) => (finishPoll = resolve)))
  detailApi.mockResolvedValueOnce(mockIncident)
  store.startPolling('vault-1', 'token', 10_000)
  await deliver(data)
  finishPoll(mockIncidentList)
  await flushPromises()
  return store
}

describe('Incident Store', () => {
  let store: Store

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.useFakeTimers()
    sseMock.instance = {
      event: ref(null),
      status: ref<'idle' | 'connecting' | 'open' | 'closed'>('idle'),
      start: vi.fn(),
      close: vi.fn(),
      stopReconnect: vi.fn(),
    }
    store = useIncidentStore()
    useAuthStore().token = 'test-token'
  })

  afterEach(() => {
    store.stopPolling()
    vi.useRealTimers()
  })

  it('reports a held-item sale failure once', async () => {
    sellApi.mockRejectedValueOnce(new Error('Sale unavailable'))

    await store.sellOverflow('vault-1', 'incident-1', 0, 'token')
    expect(sseMock.toast.error).toHaveBeenCalledTimes(1)
  })

  it('discovers a reserved rush incident without an SSE spawn event, then stops retrying', async () => {
    listApi
      .mockResolvedValueOnce(emptyList)
      .mockResolvedValueOnce(emptyList)
      .mockResolvedValue({ ...mockIncidentList, incidents: [mockIncident] })
    detailApi.mockResolvedValue(mockIncident)
    teamApi.mockResolvedValue([])
    store.startPolling('vault-1', 'test-token')
    await flushPromises()
    store.watchPendingIncident('vault-1', 'incident-1', 'test-token')
    await vi.advanceTimersByTimeAsync(1000)
    expect(store.hasActiveIncidents).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(store.hasActiveIncidents).toBe(true)
    const calls = listApi.mock.calls.length
    await vi.advanceTimersByTimeAsync(3000)

    // The one-second discovery retry has stopped; the regular combat poll continues.
    expect(listApi).toHaveBeenCalledTimes(calls + 1)
  })

  it('initializes with empty state', () => {
    expect(store.incidents.size).toBe(0)
    expect(store.activeIncidentIds).toEqual([])
    expect(store.isPolling).toBe(false)
  })

  describe('Computed Properties', () => {
    it('activeIncidents should return list of incidents', () => {
      storeWithIncident()

      expect(store.activeIncidents).toHaveLength(1)
      expect(store.activeIncidents[0]).toEqual(mockIncident)
    })

    it.each([
      [[], false],
      [['incident-1'], true],
    ])('hasActiveIncidents=%s for ids %j', (ids, expected) => {
      store.activeIncidentIds = ids as string[]

      expect(store.hasActiveIncidents).toBe(expected)
    })

    it('incidentCountByVault should count incidents per vault', () => {
      store.incidents.set('incident-1', mockIncident)
      store.incidents.set('incident-2', { ...mockIncident, id: 'incident-2', vault_id: 'vault-2' })
      store.activeIncidentIds = ['incident-1', 'incident-2']
      const counts = store.incidentCountByVault
      expect(counts['vault-1']).toBe(1)
      expect(counts['vault-2']).toBe(1)
    })
  })

  describe('fetchIncidents', () => {
    it('should fetch and store incidents', async () => {
      await fetchActive()

      expect(store.activeIncidentIds).toEqual(['incident-1'])
      expect(store.incidents.get('incident-1')).toEqual(mockIncident)
    })

    it('refreshes dwellers when the stream announces a spawn', async () => {
      const filter = useDwellerFilterStore()
      pollActive([])
      store.startPolling('vault-1', 'token', 10_000)
      await vi.advanceTimersByTimeAsync(0)
      expect(filter.dwellers).toEqual([])
      vi.mocked(axios.get).mockResolvedValue({ data: [{ id: 'responder-1', first_name: 'Ada' }] })
      await deliver({ type: 'incident_spawned' })
      await vi.advanceTimersByTimeAsync(0)
      expect(filter.dwellers).toEqual([{ id: 'responder-1', first_name: 'Ada' }])
    })

    it.each(['the stream', 'a poll'])(
      'follows attackers into the next room from %s',
      async (source) => {
        const filter = useDwellerFilterStore()
        await fetchActive()
        pollActive()
        store.startPolling('vault-1', 'token', 10_000)
        await vi.advanceTimersByTimeAsync(0)
        vi.mocked(axios.get).mockResolvedValue({ data: [{ id: 'helper-1', first_name: 'Ada' }] })
        detailApi.mockResolvedValue({ ...mockIncident, room_id: 'room-2', room_name: 'Diner' })
        if (source === 'the stream')
          await deliver({ type: 'incident_spreading', incident_id: 'incident-1' })
        else await poll()
        await vi.advanceTimersByTimeAsync(0)
        expect(filter.dwellers).toEqual([{ id: 'helper-1', first_name: 'Ada' }])
        expect(filter.allDwellers).toEqual([{ id: 'helper-1', first_name: 'Ada' }])
        expect(sseMock.toast.warning).toHaveBeenCalledExactlyOnceWith(
          'Raider Attack moved on to Diner.'
        )
      }
    )

    it('does not bring back an attack that ended while its refresh was in flight', async () => {
      await fetchActive()
      pollActive()
      store.startPolling('vault-1', 'token', 10_000)
      await vi.advanceTimersByTimeAsync(0)
      let finish!: (value: typeof mockIncident) => void
      detailApi.mockClear()
      detailApi.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
      await deliver({ type: 'incident_spreading', incident_id: 'incident-1' })
      await vi.advanceTimersByTimeAsync(0)
      expect(detailApi).toHaveBeenCalledOnce()
      await deliver({ type: 'incident_resolved', incident_id: 'incident-1', success: true })
      finish(mockIncident)
      await vi.advanceTimersByTimeAsync(0)
      expect(store.activeIncidentIds).toEqual([])
      expect(store.incidents.has('incident-1')).toBe(false)
    })

    it.each([
      ['an empty list', () => listApi.mockResolvedValueOnce(emptyList)],
      ['an invalid response', () => listApi.mockResolvedValueOnce(null as never)],
      ['an API error', () => listApi.mockRejectedValueOnce(new Error('Network error'))],
    ])('keeps no active incidents for %s', async (_label, arrange) => {
      arrange()

      await poll()
      expect(store.activeIncidentIds).toEqual([])
    })

    it('keeps the last confirmed incident when a refresh fails', async () => {
      await fetchActive()
      listApi.mockRejectedValueOnce(new Error('Network error'))

      await poll()
      expect(store.activeIncidentIds).toEqual(['incident-1'])
      expect(store.incidents.get('incident-1')).toEqual(mockIncident)
    })

    it('keeps a confirmed list when one incident detail refresh fails', async () => {
      storeWithIncident()
      listApi.mockResolvedValueOnce({
        ...mockIncidentList,
        incident_count: 2,
        incidents: [listItem(), listItem({ id: 'incident-2', room_id: 'room-2' })],
      })
      detailApi
        .mockResolvedValueOnce(mockIncident)
        .mockRejectedValueOnce(new Error('Network error'))
      await poll()
      expect(store.activeIncidentIds).toEqual(['incident-1', 'incident-2'])
    })
  })

  describe('assignResponders', () => {
    const roster = [{ id: 'dweller-2', first_name: 'Ada', last_name: 'Smith' }]

    beforeEach(() => {
      vi.mocked(axios.get).mockResolvedValue({ data: roster })
    })

    it('should refresh the incident after assigning a responder', async () => {
      assignApi.mockResolvedValueOnce(assignment(['dweller-1']))
      listApi.mockResolvedValueOnce(mockIncidentList)
      detailApi.mockResolvedValueOnce({ ...mockIncident, damage_dealt: 40 })
      teamApi.mockResolvedValueOnce([])
      await assign(['dweller-1'])
      expect(assignApi).toHaveBeenCalledWith('vault-1', 'incident-1', ['dweller-1'])
      expect(store.incidents.get('incident-1')?.damage_dealt).toBe(40)
      expect(useDwellerFilterStore().dwellers).toEqual(roster)
      expect(store.getIncidentTeam('incident-1')).toEqual([])
      expect(sseMock.toast.success).toHaveBeenCalledTimes(1)
    })

    it('warns when only part of the selected response team is accepted', async () => {
      useDwellerFilterStore().dwellers = roster as never
      assignApi.mockResolvedValueOnce(assignment(['dweller-1']))
      pollActiveOnce()
      teamApi.mockResolvedValue([])
      await assign(['dweller-1', 'dweller-2'])
      expect(sseMock.toast.warning).toHaveBeenCalledWith(
        expect.stringContaining('1 of 2 responders assigned')
      )
      expect(sseMock.toast.warning).toHaveBeenCalledWith(expect.stringContaining('Ada Smith'))
      expect(sseMock.toast.success).not.toHaveBeenCalled()
    })

    it('should rethrow assignment failures without refreshing the incident', async () => {
      storeWithIncident()
      assignApi.mockRejectedValueOnce(new Error('Assignment failed'))
      await expect(assign(['dweller-1'])).rejects.toThrow('Assignment failed')
      expect(store.incidents.get('incident-1')).toEqual(mockIncident)
      expect(store.activeIncidentIds).toEqual(['incident-1'])
      expect(useDwellerFilterStore().dwellers).toEqual([])
      expect(sseMock.toast.success).not.toHaveBeenCalled()
    })
  })

  describe('Incident teams', () => {
    it.each([
      ['loads and stores the roster for the getter', [teamMember], [teamMember]],
      ['swallows a failure without corrupting state', new Error('Network error'), []],
    ])('fetchIncidentTeam %s', async (_label, result, expected) => {
      if (result instanceof Error) teamApi.mockRejectedValueOnce(result)
      else teamApi.mockResolvedValueOnce(result)

      await store.fetchIncidentTeam('vault-1', 'incident-1', 'token')
      expect(teamApi).toHaveBeenCalledWith('vault-1', 'incident-1')
      expect(store.getIncidentTeam('incident-1')).toEqual(expected)
    })

    it('returns an empty roster for an unknown incident', () => {
      expect(store.getIncidentTeam('missing')).toEqual([])
    })

    it('assignResponders posts the union roster and refreshes the team', async () => {
      const union = ['dweller-1', 'dweller-2']
      assignApi.mockResolvedValueOnce(assignment(union))
      pollActiveOnce()
      // The spawned-incident team fetch inside fetchIncidents and the explicit
      // refresh both read the roster, so the mock must answer every call.
      teamApi.mockResolvedValue([teamMember])
      await assign(union)
      expect(assignApi).toHaveBeenCalledWith('vault-1', 'incident-1', union)
      expect(teamApi).toHaveBeenCalledWith('vault-1', 'incident-1')
      expect(store.getIncidentTeam('incident-1')).toEqual([teamMember])
    })

    it('assignResponders failure leaves the team cache untouched', async () => {
      store.incidentTeams.set('incident-1', [teamMember])
      assignApi.mockRejectedValueOnce(new Error('Assignment failed'))

      await expect(assign(['dweller-2'])).rejects.toThrow('Assignment failed')
      expect(teamApi).not.toHaveBeenCalled()
      expect(store.getIncidentTeam('incident-1')).toEqual([teamMember])
    })

    it('clears the team entry for incidents that vanish from the active list', async () => {
      storeWithIncident()
      store.incidentTeams.set('incident-1', [teamMember])
      listApi.mockResolvedValueOnce(emptyList)
      detailApi.mockRejectedValueOnce(new Error('Incident not found'))
      await poll()
      await flushPromises()
      expect(store.getIncidentTeam('incident-1')).toEqual([])
    })

    it('clearIncidents resets the team cache', () => {
      store.incidentTeams.set('incident-1', [teamMember])
      store.clearIncidents()

      expect(store.getIncidentTeam('incident-1')).toEqual([])
    })

    it('fetchIncidents loads the team for a newly spawned incident', async () => {
      pollActiveOnce()
      teamApi.mockResolvedValueOnce([teamMember])
      await poll()
      expect(teamApi).toHaveBeenCalledWith('vault-1', 'incident-1')
      expect(store.getIncidentTeam('incident-1')).toEqual([teamMember])
      expect(store.hasLoadedIncidentTeam('incident-1')).toBe(true)
    })

    it.each([[[teamMember]], [[]]])(
      'does not refetch a cached roster (%#) on later polls',
      async (team) => {
        pollActive()
        teamApi.mockResolvedValue(team as never)
        await poll()
        expect(store.hasLoadedIncidentTeam('incident-1')).toBe(true)
        expect(teamApi).toHaveBeenCalledTimes(1)
        await poll()
        expect(teamApi).toHaveBeenCalledTimes(1)
      }
    )

    it('retries the team fetch on a later poll after a transient failure', async () => {
      pollActive()
      teamApi.mockRejectedValueOnce(new Error('Network error')).mockResolvedValueOnce([teamMember])
      await poll()
      expect(store.hasLoadedIncidentTeam('incident-1')).toBe(false)
      await poll()
      expect(teamApi).toHaveBeenCalledTimes(2)
      expect(store.hasLoadedIncidentTeam('incident-1')).toBe(true)
      expect(store.getIncidentTeam('incident-1')).toEqual([teamMember])
    })

    it('hasLoadedIncidentTeam distinguishes loaded-empty from not-loaded', async () => {
      expect(store.hasLoadedIncidentTeam('incident-1')).toBe(false)
      teamApi.mockResolvedValueOnce([])

      await store.fetchIncidentTeam('vault-1', 'incident-1', 'token')
      expect(store.hasLoadedIncidentTeam('incident-1')).toBe(true)
      expect(store.getIncidentTeam('incident-1')).toEqual([])
    })

    it('counts healthy residents and arriving helpers once, excluding fallen helpers', () => {
      store.activeIncidentIds = ['incident-1']
      store.incidents.set('incident-1', mockIncident)
      const resident = { room_id: 'room-1', health: 50, age_group: 'adult', status: 'working' }
      useDwellerFilterStore().dwellers = [
        { ...resident, id: 'resident' },
        { ...resident, id: 'dweller-1' },
        { ...resident, id: 'fallen', health: 0, status: 'dead' },
      ] as never
      store.incidentTeams.set('incident-1', [teamMember, { ...teamMember, dweller_id: 'fallen' }])
      expect(store.totalResponderCount).toBe(2)
      store.incidentTeams.set('incident-1', [teamMember])
      expect(store.totalResponderCount).toBe(2)
    })

    it('totalResponderCount sums the designated rosters of active incidents', () => {
      store.activeIncidentIds = ['incident-1', 'incident-2']
      store.incidentTeams.set('incident-1', [
        teamMember,
        { ...teamMember, id: 'tm-2', dweller_id: 'dweller-2' },
      ])
      store.incidentTeams.set('incident-2', [teamMember])
      expect(store.totalResponderCount).toBe(3)
      store.incidentTeams.clear()
      expect(store.totalResponderCount).toBe(0)
    })
  })

  it('rejects malformed lists for the scheduler without clearing active incidents', async () => {
    store.activeIncidentIds = ['existing-incident']
    listApi.mockResolvedValue({} as never)
    await expect(store.fetchIncidents('vault-1', 'token', true)).rejects.toThrow(
      'Malformed incident list response'
    )
    expect(store.activeIncidentIds).toEqual(['existing-incident'])
  })

  describe('Polling', () => {
    it('uses the configured idle fallback cadence when SSE is disconnected', async () => {
      listApi.mockResolvedValue(emptyList)
      store.startPolling('vault-1', 'token')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(9999)
      expect(listApi).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(listApi).toHaveBeenCalledTimes(2)
    })

    it('refreshes active combat every two seconds and restores idle cadence after resolution', async () => {
      pollActive([])
      store.startPolling('vault-1', 'token')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(1999)
      expect(listApi).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(listApi).toHaveBeenCalledTimes(2)
      listApi.mockResolvedValue(emptyList)
      detailApi.mockResolvedValueOnce({ ...mockIncident, status: IncidentStatus.RESOLVED })
      await vi.advanceTimersByTimeAsync(2000)
      expect(store.hasActiveIncidents).toBe(false)
      const calls = listApi.mock.calls.length
      await vi.advanceTimersByTimeAsync(9999)
      expect(listApi).toHaveBeenCalledTimes(calls)
      await vi.advanceTimersByTimeAsync(1)
      expect(listApi).toHaveBeenCalledTimes(calls + 1)
    })

    it('starts polling, fetches immediately and stops on demand', async () => {
      pollActive()
      store.startPolling('vault-1', 'token', 1000)
      expect(store.isPolling).toBe(true)
      await vi.advanceTimersByTimeAsync(1000)
      expect(listApi).toHaveBeenCalledTimes(2) // Initial + 1 poll
      store.stopPolling()
      expect(store.isPolling).toBe(false)
    })

    it.each([
      ['a live incident', mockIncidentList, 1],
      ['nothing live', emptyList, 1],
    ])('handles an open stream with %s', async (_label, list, initialCalls) => {
      listApi.mockResolvedValue(list)
      detailApi.mockResolvedValue(mockIncident)
      store.startPolling('vault-1', 'token', 1000)
      sseMock.instance.status.value = 'open'
      await nextTick()
      await vi.advanceTimersByTimeAsync(1000)

      // A live incident must keep refreshing; with nothing live the stream alone is enough.
      if (list.incident_count > 0) expect(listApi.mock.calls.length).toBeGreaterThan(initialCalls)
      else expect(listApi).toHaveBeenCalledTimes(initialCalls)
    })

    it('keeps polling when the stream closes', async () => {
      pollActive()
      store.startPolling('vault-1', 'token', 10000)
      sseMock.instance.status.value = 'open'
      await nextTick()
      sseMock.instance.status.value = 'closed'
      await nextTick()
      await vi.advanceTimersByTimeAsync(10000)
      expect(listApi.mock.calls.length).toBeGreaterThan(1)
    })

    it('announces an event once after the stream was restarted', async () => {
      listApi.mockResolvedValue(emptyList)
      store.startPolling('vault-1', 'token')
      store.startPolling('vault-1', 'token')
      store.startPolling('vault-1', 'token')
      await flushPromises()
      listApi.mockClear()

      await deliver({ type: 'incident_spawned', incident_id: 'incident-9' })

      expect(listApi).toHaveBeenCalledTimes(1)
    })

    it('restarts polling when startPolling is called while already polling', async () => {
      pollActive()
      store.startPolling('vault-1', 'token', 1000)
      expect(store.isPolling).toBe(true)

      // A second call replaces the poller instead of leaving two intervals running.
      store.startPolling('vault-1', 'token', 1000)
      expect(store.isPolling).toBe(true)
      const callsAfterRestart = listApi.mock.calls.length
      await vi.advanceTimersByTimeAsync(1000)
      expect(listApi.mock.calls.length).toBe(callsAfterRestart + 1)
    })
  })

  describe('spawnDebugIncident', () => {
    it.each([
      [undefined, 'raider_attack', 5, 'Incident Spawned: raider attack (Difficulty: 5)'],
      ['fire', 'fire', 3, 'Incident Spawned: fire (Difficulty: 3)'],
    ])('spawns %s and refreshes the list', async (requested, type, difficulty, message) => {
      spawnApi.mockResolvedValueOnce({
        message: 'Incident spawned',
        incident_id: 'incident-1',
        type,
        room_id: 'room-1',
        difficulty,
      })
      pollActiveOnce()
      await store.spawnDebugIncident('vault-1', 'token', requested as never)
      if (requested) expect(spawnApi).toHaveBeenCalledWith('vault-1', 'fire')
      expect(sseMock.toast.success).toHaveBeenCalledWith(message)
      expect(store.activeIncidentIds).toEqual(['incident-1'])
      expect(store.incidents.get('incident-1')).toEqual(mockIncident)
    })

    it('should handle spawn failure', async () => {
      spawnApi.mockRejectedValueOnce(new Error('Spawn failed'))
      await expect(store.spawnDebugIncident('vault-1', 'token')).rejects.toThrow('Spawn failed')
      expect(store.incidents.size).toBe(0)
      expect(store.activeIncidentIds).toEqual([])
      expect(sseMock.toast.success).not.toHaveBeenCalled()
      expect(sseMock.toast.error).toHaveBeenCalledTimes(1)
    })
  })

  describe('Utility Methods', () => {
    it('clearIncidents should reset state', () => {
      storeWithIncident()

      store.clearIncidents()
      expect(store.incidents.size).toBe(0)
      expect(store.activeIncidentIds).toEqual([])
    })

    it.each([
      ['incident-1', mockIncident],
      ['non-existent', undefined],
    ])('getIncidentById(%s) returns the record or undefined', (id, expected) => {
      store.incidents.set('incident-1', mockIncident)

      expect(store.getIncidentById(id)).toEqual(expected)
    })
  })

  describe('Multiple Incident Handling', () => {
    it('should handle multiple incidents correctly', async () => {
      listApi.mockResolvedValueOnce({
        ...mockIncidentList,
        incident_count: 2,
        incidents: [
          listItem(),
          listItem({
            id: 'incident-2',
            type: IncidentType.FIRE,
            status: IncidentStatus.SPREADING,
            room_id: 'room-2',
          }),
        ],
      })
      detailApi.mockResolvedValue(mockIncident)
      await poll()
      expect(store.activeIncidentIds).toHaveLength(2)
      expect(store.activeIncidentIds).toEqual(['incident-1', 'incident-2'])
    })

    it('should detect resolved incidents and remove them', async () => {
      store.activeIncidentIds = ['incident-1', 'incident-2']

      // Now only incident-1 is active
      pollActive()
      await poll()
      expect(store.activeIncidentIds).toEqual(['incident-1'])
    })
  })

  describe('Aftermath', () => {
    it('retains the final structured journal for scene playback', async () => {
      const final = {
        ...mockIncident,
        status: IncidentStatus.RESOLVED,
        events: [
          { id: 'start', kind: 'turn', message: 'Responders attack', data: null },
          {
            id: 'final',
            kind: 'hit',
            message: 'Final hit',
            data: null,
            action: { actor_id: 'd1', targets: [{ target_id: 'threat', damage: 1 }] },
          },
        ],
      }
      await fetchResolved(final)
      expect(store.aftermathForRoom('room-1')?.rounds).toBe(1)
      expect(store.aftermathForRoom('room-1')?.scene).toEqual(final)
      expect(store.aftermathForRoom('room-1')?.sceneLoading).toBe(false)
      expect(store.activeIncidents).toEqual([])
    })

    it('files the report under the room where the fight really ended', async () => {
      await fetchResolved({
        ...mockIncident,
        status: IncidentStatus.RESOLVED,
        room_id: 'room-2',
        room_name: 'Diner',
      })
      expect(store.aftermathForRoom('room-1')).toBeUndefined()
      expect(store.aftermathForRoom('room-2')).toMatchObject({
        roomId: 'room-2',
        roomName: 'Diner',
      })
      expect(store.aftermaths.size).toBe(1)
    })

    it('does not replace a newer report in the room where the fight ended', async () => {
      const newer = { ...mockIncident, id: 'incident-2', start_time: '2025-01-02T00:00:00Z' }
      const seeded = storeWithIncident()
      seeded.aftermaths.set('room-2', { incidentId: newer.id, scene: newer } as never)
      await fetchResolved({ ...mockIncident, status: IncidentStatus.RESOLVED, room_id: 'room-2' })
      expect(store.aftermathForRoom('room-2')?.incidentId).toBe('incident-2')
      expect(store.aftermathForRoom('room-1')?.incidentId).toBe('incident-1')
    })

    it('discards an old final-journal response after clearing the account', async () => {
      storeWithIncident()
      listApi.mockResolvedValueOnce(emptyList)
      let finish!: (incident: Incident) => void
      detailApi.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
      await poll()
      expect(store.aftermathForRoom('room-1')?.sceneLoading).toBe(true)
      store.clearIncidents()
      finish({ ...mockIncident, status: IncidentStatus.RESOLVED })
      await flushPromises()
      expect(store.aftermaths.size).toBe(0)
      expect(sseMock.playSound).not.toHaveBeenCalledWith('incidentVictory', 'sfx')
    })

    it('summarises a victory with the caps it recovered', async () => {
      await resolveVictory()
      expect(store.aftermathForRoom('room-1')).toMatchObject({
        incidentId: 'incident-1',
        roomId: 'room-1',
        roomName: 'Power Generator',
        outcome: 'victory',
        capsEarned: 50,
        damageDealt: 10,
        enemiesDefeated: 2,
        rounds: 0,
      })
    })

    it.each(['bell', 'stream', 'poll', 'journal'] as const)(
      'holds one result when %s arrives first',
      async (first) => {
        await startStream()
        await flushPromises()
        const inbox = useNotificationInboxStore()
        const close = store.registerPlayback('incident-1', 'window')
        const bell = () => {
          inbox.receiveNotification({
            id: 'note',
            vault_id: 'vault-1',
            notification_type: 'combat_victory',
            meta_data: { incident_id: 'incident-1' },
            is_read: false,
          } as never)
          inbox.noteUnreadArrival()
        }
        detailApi.mockResolvedValueOnce({ ...mockIncident, status: IncidentStatus.RESOLVED })
        if (first === 'journal') {
          listApi.mockResolvedValueOnce(mockIncidentList)
          await poll()
        }
        if (first === 'poll') {
          listApi.mockResolvedValueOnce(emptyList)
          await poll()
        }
        if (first === 'bell') bell()
        await deliver(resolvedEvent())
        if (first !== 'bell') bell()
        await flushPromises()
        expect(inbox.unreadCount).toBe(0)
        expect(inbox.recentNotifications).toHaveLength(0)
        expect(sseMock.toast.success).not.toHaveBeenCalled()
        expect(sseMock.playSound).not.toHaveBeenCalledWith('incidentVictory', 'sfx')
        expect(sseMock.stopAlarm).not.toHaveBeenCalled()
        expect(store.hasActiveIncidents).toBe(true)
        store.finishPlayback('incident-1')
        close()
        await deliver(resolvedEvent())
        expect(inbox.unreadCount).toBe(1)
        expect(inbox.recentNotifications).toHaveLength(1)
        expect(sseMock.toast.success).toHaveBeenCalledTimes(1)
        expect(sseMock.playSound).toHaveBeenCalledExactlyOnceWith('incidentVictory', 'sfx')
        expect(sseMock.restoreMusic).toHaveBeenCalledTimes(1)
      }
    )

    it('releases playback while hidden and announces the defeat once on return', async () => {
      const close = store.registerPlayback('incident-1', 'grid')
      await resolveDefeat()
      const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      expect(store.playbackOwner('incident-1')).toBeUndefined()
      expect(sseMock.toast.error).not.toHaveBeenCalled()
      state.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      state.mockRestore()
      close()
      vi.advanceTimersByTime(8000)
      expect(sseMock.toast.error).toHaveBeenCalledTimes(1)
    })

    it.each(['cap', 'close', 'account', 'vault', 'leave'])(
      'releases a held defeat on %s',
      async (reason) => {
        useVaultStore().activeVaultId = 'vault-1'
        const close = store.registerPlayback('incident-1', 'grid')
        await resolveDefeat()
        expect(sseMock.toast.error).not.toHaveBeenCalled()
        if (reason === 'close') close()
        if (reason === 'leave') store.stopPolling()
        if (reason === 'account') useAuthStore().sessionGeneration++
        if (reason === 'vault') useVaultStore().activeVaultId = 'vault-2'
        if (reason === 'cap') vi.advanceTimersByTime(8000)
        expect(sseMock.toast.error).toHaveBeenCalledTimes(
          ['account', 'vault'].includes(reason) ? 0 : 1
        )
        close()
        vi.advanceTimersByTime(8000)
        expect(sseMock.toast.error).toHaveBeenCalledTimes(
          ['account', 'vault'].includes(reason) ? 0 : 1
        )
      }
    )

    it('keeps the alarm while the other fight is active', async () => {
      store.registerPlayback('incident-1', 'window')
      await resolveVictory()
      store.activeIncidentIds = ['other']
      store.finishPlayback('incident-1')
      await nextTick()
      expect(sseMock.stopAlarm).not.toHaveBeenCalled()
      await deliver(resolvedEvent({ incident_id: 'other' }))
      expect(sseMock.stopAlarm).toHaveBeenCalledTimes(1)
    })

    it('summarises a defeat so the room shows what was lost', async () => {
      await resolveDefeat()

      expect(store.aftermathForRoom('room-1')).toMatchObject({ outcome: 'defeat', capsEarned: 0 })
    })

    it('keeps the summary when the resolution frame is re-delivered', async () => {
      await resolveVictory()
      await deliver(resolvedEvent({ caps_earned: 50 }))

      expect(store.aftermathForRoom('room-1')).toMatchObject({ outcome: 'victory', capsEarned: 50 })
    })

    it('announces a hazard victory without promising caps', async () => {
      await resolveVictory(0)

      expect(sseMock.toast.success).toHaveBeenCalledWith(
        'Incident resolved — responders earned experience.'
      )
    })

    it('ignores an older empty list that arrives after a newer active list', async () => {
      const stale = Promise.withResolvers<IncidentListResponse>()
      listApi.mockReturnValueOnce(stale.promise)
      const older = poll()
      await fetchActive()
      detailApi.mockClear()
      stale.resolve(emptyList)
      await older
      expect(detailApi).not.toHaveBeenCalled()
      expect(store.activeIncidentIds).toEqual(['incident-1'])
      expect(store.aftermaths.size).toBe(0)
    })

    it.each(['detail', 'list', 'return'])(
      'silently restores a provisional ending from %s',
      async (source) => {
        useVaultStore().activeVaultId = 'vault-1'
        storeWithIncident()
        store.registerPlayback('incident-1', 'grid')
        const detail = Promise.withResolvers<Incident>()
        listApi.mockResolvedValueOnce(emptyList)
        detailApi.mockReturnValueOnce(detail.promise)
        await poll()
        expect(store.playbackOwner('incident-1')).toBe('grid')
        expect(store.aftermathForRoom('room-1')?.outcome).toBe('unknown')
        const notify = vi.fn()
        store.afterPlayback('incident-1', notify)
        if (source === 'return') {
          useVaultStore().activeVaultId = 'vault-2'
          useVaultStore().activeVaultId = 'vault-1'
        }
        if (source === 'detail')
          detail.resolve({ ...mockIncident, status: IncidentStatus.SPREADING })
        else {
          pollActive()
          await poll()
          detail.resolve({ ...mockIncident, status: IncidentStatus.RESOLVED })
        }
        await flushPromises()
        vi.advanceTimersByTime(8000)
        expect(store.activeIncidentIds).toEqual(['incident-1'])
        expect(store.activeIncidents[0]?.status).toBe(
          source === 'detail' ? IncidentStatus.SPREADING : IncidentStatus.ACTIVE
        )
        expect(store.aftermaths.size).toBe(0)
        expect(store.playbackOwner('incident-1')).toBeUndefined()
        expect(notify).not.toHaveBeenCalled()
        expect(sseMock.toast.error).not.toHaveBeenCalled()
        expect(sseMock.playSound).not.toHaveBeenCalled()
      }
    )

    it('records an unknown outcome when only the poll sees the incident end', async () => {
      await fetchResolved(new Error('Incident not found'))
      expect(store.aftermathForRoom('room-1')).toMatchObject({
        incidentId: 'incident-1',
        outcome: 'unknown',
        capsEarned: 0,
        roomName: 'Power Generator',
      })
    })

    it.each([
      [
        'victory with loot',
        { status: IncidentStatus.RESOLVED, loot: { caps: 35, items: [] } },
        { outcome: 'victory', capsEarned: 35 },
        'incidentVictory',
      ],
      [
        'failure without loot',
        { status: IncidentStatus.FAILED, loot: null },
        { outcome: 'defeat', capsEarned: 0 },
        'incidentDefeat',
      ],
    ] as const)(
      'reconciles a missed %s from the incident record',
      async (_label, record, expected, cue) => {
        await fetchResolved({ ...mockIncident, ...record } as Incident)
        expect(store.aftermathForRoom('room-1')).toMatchObject(expected)
        expect(sseMock.playSound).toHaveBeenCalledWith(cue, 'sfx')
      }
    )

    it('reports the experience a resolved incident paid', async () => {
      await fetchResolved({
        ...mockIncident,
        status: IncidentStatus.RESOLVED,
        loot: { caps: 0, experience: 45, items: [] },
      } as Incident)
      expect(store.aftermathForRoom('room-1')).toMatchObject({
        outcome: 'victory',
        experienceEarned: 45,
      })
    })

    it('invents no aftermath when an incident is merely first seen', async () => {
      await fetchActive()

      expect(store.aftermathForRoom('room-1')).toBeUndefined()
    })

    it.each([
      ['clearAftermath', (s: Store) => s.clearAftermath('room-1')],
      ['clearIncidents', (s: Store) => s.clearIncidents()],
    ])('%s drops the summary', async (_label, dismiss) => {
      await resolveViaSse(resolvedEvent())
      dismiss(store)

      expect(store.aftermathForRoom('room-1')).toBeUndefined()
    })
  })

  it('shows who works in the room again once the result is dismissed', async () => {
    useVaultStore().activeVaultId = 'vault-1'
    vi.mocked(axios.get).mockResolvedValue({ data: [{ id: 'worker-1', first_name: 'Ada' }] })
    store.clearAftermath('room-1')
    await vi.dynamicImportSettled()
    await vi.advanceTimersByTimeAsync(0)
    expect(useDwellerFilterStore().dwellers).toEqual([{ id: 'worker-1', first_name: 'Ada' }])
  })

  describe('Spawn alert', () => {
    it('loops the alarm and ducks the music when an incident spawns', async () => {
      pollActiveOnce()

      await poll()
      await nextTick()
      expect(sseMock.startAlarm).toHaveBeenCalled()
      expect(sseMock.duckMusic).toHaveBeenCalled()
    })

    it('stops the alarm and restores the music when the chain ends', async () => {
      store.activeIncidentIds = ['incident-1']
      await nextTick()
      sseMock.startAlarm.mockClear()
      listApi.mockResolvedValueOnce({ incidents: [] })
      await poll()
      await nextTick()
      expect(sseMock.startAlarm).not.toHaveBeenCalled()
      expect(sseMock.stopAlarm).toHaveBeenCalled()
      expect(sseMock.restoreMusic).toHaveBeenCalled()
    })
  })

  describe('Combat SFX', () => {
    it('plays the per-incident spawn sound once per incident id', async () => {
      pollActive()

      await poll()
      await poll()
      expect(sseMock.playSound).toHaveBeenCalledWith('incidentRaider', 'sfx')
      expect(raiderCues()).toHaveLength(1)
    })

    it('maps each incident type to its own spawn sound', async () => {
      listApi.mockResolvedValueOnce({
        ...mockIncidentList,
        incidents: [listItem({ id: 'incident-2', type: IncidentType.FIRE })],
      })
      detailApi.mockResolvedValueOnce({
        ...mockIncident,
        id: 'incident-2',
        type: IncidentType.FIRE,
      })
      await poll()
      expect(sseMock.playSound).toHaveBeenCalledWith('incidentFire', 'sfx')
    })

    it('refreshes the vault controls when a spawn automatically pauses it', async () => {
      const refresh = vi.spyOn(useVaultStore(), 'fetchGameState').mockResolvedValue(undefined)
      pollActive()
      store.startPolling('vault-1', 'token', 10_000)
      await deliver({ type: 'incident_spawned', is_paused: true })
      await flushPromises()
      expect(refresh).toHaveBeenCalledWith('vault-1')
    })

    it('does not double-play the spawn sound when SSE and poll both see the incident', async () => {
      pollActive()
      store.startPolling('vault-1', 'token', 10_000)
      await Promise.resolve()
      await deliver({
        type: 'incident_spawned',
        incident_id: 'incident-1',
        incident_type: 'raider_attack',
      })
      await flushPromises()
      await poll()
      expect(raiderCues()).toHaveLength(1)
    })

    it('plays the defeat sound when an incident is lost', async () => {
      await startStream()
      await deliver({ type: 'incident_resolved', incident_id: 'incident-1', success: false })

      expect(sseMock.playSound).toHaveBeenCalledWith('incidentDefeat', 'sfx')
    })

    it('plays a hit sound on a new round but not on first sight', async () => {
      queueJournals([], [roundEvent('e1', 'Round 1')])

      await poll()
      noHitCue()
      await poll()
      hitCue()
    })

    it('does not replay the hit sound or lower the count when a stale response resolves late', async () => {
      const round1 = roundEvent('e1', 'Round 1')
      const round2 = roundEvent('e2', 'Round 2')
      queueJournals([round1])
      await poll()
      noHitCue()

      // Two overlapping polls race; the stale (1-event) response resolves after the fresh (2-event) one.
      const [resolveFresh, resolveStale] = deferDetailResponses(2)
      const pollA = poll()
      const pollB = poll()
      await flushPromises()
      resolveFresh({ ...mockIncident, events: [round1, round2] })
      await flushPromises()
      hitCue()
      sseMock.playSound.mockClear()
      resolveStale({ ...mockIncident, events: [round1] })
      await flushPromises()
      await Promise.all([pollA, pollB])
      noHitCue()

      // The count was never lowered, so a later fresh response must not replay the hit.
      detailApi.mockResolvedValueOnce({ ...mockIncident, events: [round1, round2] })
      await poll()
      noHitCue()
    })

    it('drops a detail response that resolves after the poll context ended', async () => {
      const round1 = roundEvent('e1', 'Round 1')
      queueJournals([round1])
      await poll()

      // The account is cleared while the detail request is still in flight, so the
      // late payload belongs to a context that no longer exists.
      const [resolveLate] = deferDetailResponses(1)
      const abandoned = poll()
      await flushPromises()
      store.clearIncidents()
      resolveLate({ ...mockIncident, events: [round1, roundEvent('e2', 'Round 2')] })
      await abandoned

      expect(store.incidents.size).toBe(0)
      expect(store.activeIncidentIds).toEqual([])
      expect(sseMock.playSound).not.toHaveBeenCalledWith('incidentHit', 'sfx')
    })

    it('keeps the hit sound for combat lines but not for an assignment in the full window', async () => {
      queueJournals(journalWindow(1), journalWindow(2, 'responders_assigned'), journalWindow(3))
      await poll()
      noHitCue()
      await poll()
      noHitCue()
      await poll()
      hitCue()
    })

    it('rejects an older full journal window that resolves after a newer one', async () => {
      queueJournals(journalWindow(1))
      await poll()
      const [resolveOlder, resolveNewer] = deferDetailResponses(2)
      const olderPoll = poll()
      const newerPoll = poll()
      await flushPromises()
      resolveNewer({ ...mockIncident, events: journalWindow(2) })
      await flushPromises()
      hitCue()
      sseMock.playSound.mockClear()
      resolveOlder({ ...mockIncident, events: journalWindow(1) })
      await flushPromises()
      await Promise.all([olderPoll, newerPoll])
      noHitCue()
      expect(store.incidents.get('incident-1')?.events.at(-1)?.id).toBe('e41')
    })

    it('still plays the hit sound when the rolling journal window is full', async () => {
      queueJournals(journalWindow(1), journalWindow(2))
      await poll()
      noHitCue()
      await poll()
      hitCue()
    })
  })

  describe('SSE notifications', () => {
    it('announces a successful incident resolution', async () => {
      await resolveAgainstStalePoll(resolvedEvent({ caps_earned: 50 }))

      expect(store.activeIncidentIds).toEqual([])
      expect(sseMock.toast.success).toHaveBeenCalledWith('Incident victory — recovered 50 caps.')
      expect(sseMock.playSound).toHaveBeenCalledWith('incidentVictory', 'sfx')
    })

    it('announces the experience a zero-caps victory paid', async () => {
      await resolveViaSse({
        type: 'incident_resolved',
        incident_id: 'incident-1',
        success: true,
        caps_earned: 0,
        experience_earned: 45,
      })
      expect(store.aftermathForRoom('room-1')).toMatchObject({ experienceEarned: 45 })
      expect(sseMock.toast.success).toHaveBeenCalledWith(
        'Incident victory — responders earned 45 XP.'
      )
    })

    it('announces a lost incident so a failure is never silent', async () => {
      await resolveAgainstStalePoll(resolvedEvent({ success: false }))
      expect(store.activeIncidentIds).toEqual([])
      expect(sseMock.toast.error).toHaveBeenCalledWith(
        `Incident lost — ${mockIncident.type.replace(/_/g, ' ')} overran ${mockIncident.room_name}.`
      )
      expect(sseMock.playSound).toHaveBeenCalledWith('incidentDefeat', 'sfx')
    })

    it('announces a lost incident even when its details were already dropped', async () => {
      store.activeIncidentIds = ['incident-9']
      pollActive()
      store.startPolling('vault-1', 'token', 10_000)
      await Promise.resolve()
      await deliver({ type: 'incident_resolved', incident_id: 'incident-9', success: false })
      expect(sseMock.toast.error).toHaveBeenCalledWith(
        'Incident lost — the threat was not contained.'
      )
    })

    it.each([
      [true, 50, 'success'],
      [false, 0, 'error'],
    ] as const)(
      'announces a resolution (success=%s) only once when the event is re-delivered',
      async (success, capsEarned, channel) => {
        await startStream()
        const event = {
          type: 'incident_resolved',
          incident_id: 'incident-1',
          success,
          caps_earned: capsEarned,
        }
        await deliver(event)
        await deliver(event)
        expect(sseMock.toast[channel]).toHaveBeenCalledTimes(1)
      }
    )
  })

  describe('Overflow claims', () => {
    const heldLoot = [{ item_type: 'weapon', rarity: 'common', name: 'Raider Pistol' }]
    const resolved = { type: 'incident_resolved', incident_id: 'incident-1', success: true }

    it.each(['finished', 'playing', 'poll'])(
      'keeps held loot across vault switches when the fight is %s',
      async (phase) => {
        const vault = useVaultStore()
        vault.activeVaultId = 'vault-1'
        await startStream()
        await flushPromises()
        const close = store.registerPlayback('incident-1', 'window')
        const journal = Promise.withResolvers<Incident>()
        detailApi.mockReturnValueOnce(journal.promise)
        if (phase === 'poll') {
          listApi.mockResolvedValueOnce(emptyList)
          await poll()
        } else await deliver(resolved)
        expect(store.aftermathForRoom('room-1')?.sceneLoading).toBe(true)
        const final = { ...mockIncident, status: IncidentStatus.RESOLVED, unclaimed_loot: heldLoot }
        if (phase === 'finished') {
          journal.resolve(final)
          await flushPromises()
          store.finishPlayback('incident-1')
        }
        vi.clearAllMocks()
        if (phase === 'finished') {
          listApi.mockResolvedValueOnce(emptyList)
          store.startPolling('vault-2', 'token')
        }
        if (phase === 'playing') store.stopPolling(true)
        vault.activeVaultId = 'vault-2'
        expect(store.playbackOwner('incident-1')).toBeUndefined()
        close()
        if (phase !== 'finished') journal.resolve(final)
        await flushPromises()
        vi.advanceTimersByTime(8000)
        expect(sseMock.toast.success).not.toHaveBeenCalled()
        expect(sseMock.playSound).not.toHaveBeenCalledWith('incidentVictory', 'sfx')

        vault.activeVaultId = 'vault-1'
        expect(store.playbackOwner('incident-1')).toBeUndefined()
        expect(store.aftermathForRoom('room-1')).toMatchObject({
          outcome: 'victory',
          sceneLoading: false,
          scene: final,
          unclaimed: heldLoot,
        })
        store.observeResult('incident-1', 'victory', 0, 0, 'vault-1')
        expect(sseMock.toast.success).not.toHaveBeenCalled()
        useAuthStore().sessionGeneration++
        expect(store.aftermaths.size).toBe(0)
      }
    )

    it('reloads held loot once the incident is resolved', async () => {
      listApi.mockResolvedValueOnce(mockIncidentList)
      // The detail refresh and the aftermath reload both fetch the incident, and
      // either may run first, so every answer carries the held loot.
      detailApi.mockResolvedValue({ ...mockIncident, unclaimed_loot: heldLoot })
      storeWithIncident()
      store.startPolling('vault-1', 'token', 10_000)
      await Promise.resolve()
      await deliver(resolved)
      await flushPromises()
      expect(store.aftermathForRoom('room-1')?.unclaimed).toEqual(heldLoot)
    })

    it('stores a held item and updates the aftermath', async () => {
      await resolveViaSse(resolved)
      takeApi.mockResolvedValueOnce({ caps_granted: 0, unclaimed_loot: [] })
      await store.takeOverflow('vault-1', 'incident-1', 0, 'token')
      expect(takeApi).toHaveBeenCalledWith('vault-1', 'incident-1', 0)
      expect(invalidateVaultProjections).toHaveBeenCalledWith('vault-1')
      expect(store.aftermathForRoom('room-1')?.unclaimed).toEqual([])
    })

    it('sells a held item for its caps', async () => {
      await resolveViaSse(resolved)
      sellApi.mockResolvedValueOnce({ caps_granted: 12, unclaimed_loot: [] })
      await store.sellOverflow('vault-1', 'incident-1', 0, 'token')
      expect(sellApi).toHaveBeenCalledWith('vault-1', 'incident-1', 0)
      expect(invalidateVaultProjections).toHaveBeenCalledWith('vault-1')
      expect(sseMock.toast.success).toHaveBeenCalledWith('Sold for 12 caps.')
    })

    it('only blames storage when the take fails with 409', async () => {
      await resolveViaSse(resolved)
      takeApi.mockRejectedValueOnce({ response: { status: 409 } })
      await store.takeOverflow('vault-1', 'incident-1', 0, 'token')
      expect(sseMock.toast.error).toHaveBeenCalledTimes(1)
      expect(sseMock.toast.error).toHaveBeenCalledWith(
        'Storage is full — sell the item or free a slot.'
      )
      sseMock.toast.error.mockClear()
      takeApi.mockRejectedValueOnce({ response: { status: 500 } })
      await store.takeOverflow('vault-1', 'incident-1', 0, 'token')
      expect(sseMock.toast.error).toHaveBeenCalledTimes(1)
      expect(sseMock.toast.error).toHaveBeenCalledWith('Could not store the held item.')
      expect(sseMock.toast.error).not.toHaveBeenCalledWith(
        'Storage is full — sell the item or free a slot.'
      )
    })
  })
})
