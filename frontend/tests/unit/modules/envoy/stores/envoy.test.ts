import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import type {
  EnvoyConfig,
  EnvoyFiling,
  EnvoyRelation,
  EnvoySignal,
  Raid,
} from '@/modules/envoy/models/envoy'
import { useEnvoyStore } from '@/modules/envoy/stores/envoy'
import { useToast } from '@/core/composables/useToast'

const api = vi.hoisted(() => ({
  defence: vi.fn(),
  signals: vi.fn(),
  hail: vi.fn(),
  fileTreaty: vi.fn(),
  declareWar: vi.fn(),
  launchRaid: vi.fn(),
  scoutRaid: vi.fn(),
  raids: vi.fn(),
  activeRaids: vi.fn(),
  respond: vi.fn(),
  log: vi.fn(),
  config: vi.fn(),
}))
const polling = vi.hoisted(() => ({ pause: vi.fn(), resume: vi.fn() }))

vi.mock('@/modules/envoy/services/envoyService', () => ({ envoyService: api }))
// The band poller is the lifecycle under test, not a timer: assert resume, not ticks.
vi.mock('@/core/composables/usePolling', () => ({
  usePolling: () => ({ pause: polling.pause, resume: polling.resume, isActive: { value: false } }),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

const CONFIG: EnvoyConfig = {
  enabled: true,
  trade_gate: 'standoff',
  hail_radius: 2,
  filing_ttl_hours: 48,
  refusal_lock_hours: 24,
  repropose_hours: 72,
  ceasefire_days: 7,
  war_upkeep_per_level: 10,
  footing_penalty_pct: 5,
  fatigue_start_days: 14,
  fatigue_ramp_days: 7,
  arbitration_day: 3,
  accord_upkeep: 300,
  compact_upkeep: 1500,
  unjust_war_multiplier: 2,
  stake_pct: 10,
  stake_min: 50,
  stake_max: 500,
  raid_duration_minutes: 30,
  raid_party_max: 3,
  raid_fallback_guard_max: 3,
  raid_loot_pct: 10,
  raid_loot_min: 25,
  raid_loot_max: 500,
  raid_item_name: 'Scrap Metal',
  raid_base_xp: 30,
  raid_win_xp: 60,
}

function signal(overrides: Partial<EnvoySignal>): EnvoySignal {
  return {
    vault_id: 'vault-2',
    number: 2,
    owner_username: 'ada',
    status: 'UNMET',
    standing: 0,
    distance: 1,
    can_hail: false,
    incoming_hail: false,
    trade_locked: false,
    upkeep_per_day: 0,
    ...overrides,
  }
}

function relation(overrides: Partial<EnvoyRelation> = {}): EnvoyRelation {
  return {
    vault_id: 'vault-2',
    status: 'WAR',
    standing: -25,
    status_since: '2026-01-02T00:00:00Z',
    war_started_at: '2026-01-02T00:00:00Z',
    ceasefire_until: null,
    ...overrides,
  }
}

function raid(overrides: Partial<Raid> = {}): Raid {
  return {
    raid_id: 'raid-1',
    attacker_vault_id: 'vault-1',
    defender_vault_id: 'vault-3',
    target_vault_id: 'vault-3',
    target_number: 3,
    target_name: 'Vault 003',
    incoming: false,
    status: 'TRAVELLING',
    resolves_at: '2026-01-05T00:00:00Z',
    outcome: null,
    loot_caps: 0,
    xp_per_survivor: 0,
    loot_item: null,
    loot_carrier: null,
    casualties: [],
    created_at: '2026-01-04T00:00:00Z',
    resolved_at: null,
    ...overrides,
  }
}

function filing(overrides: Partial<EnvoyFiling>): EnvoyFiling {
  return {
    filing_id: 'filing-1',
    kind: 'HAIL',
    status: 'PENDING',
    from_vault_id: 'vault-2',
    to_vault_id: 'vault-1',
    terms: {},
    incoming: true,
    created_at: '2026-01-01T00:00:00Z',
    expires_at: '2026-01-03T00:00:00Z',
    responded_at: null,
    ...overrides,
  }
}

const contact = signal({ vault_id: 'vault-3', number: 3, status: 'CONTACT', distance: 0.5 })
const near = signal({ vault_id: 'vault-4', number: 4, distance: 1.5, can_hail: true })
const far = signal({ vault_id: 'vault-5', number: 5, distance: 3, can_hail: true })
const inbound = signal({
  vault_id: 'vault-6',
  number: 6,
  distance: 9,
  incoming_hail: true,
})

describe('envoy store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    api.signals.mockResolvedValue([contact, near, far, inbound])
    api.log.mockResolvedValue([])
    api.config.mockResolvedValue(CONFIG)
    api.raids.mockResolvedValue([])
  })

  it.each(['switch', 'logout'])('discards a delayed defence after a %s', async (change) => {
    const store = useEnvoyStore()
    await store.load('vault-1')
    const pending = deferred<unknown>()
    api.defence.mockReturnValueOnce(pending.promise)
    const read = store.loadDefence()
    if (change === 'switch') await store.load('vault-2')
    else store.clearSession()
    pending.resolve({ room_name: 'Diner', guards: [], total_power: 0 })
    await read
    expect(store.defence).toBeNull()
    expect(store.defenceLoading).toBe(false)
  })

  it('loads the band, applies the server knobs and orders the roster', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')

    expect(api.config).toHaveBeenCalledWith('vault-1')
    expect(store.config?.filing_ttl_hours).toBe(48)
    expect(store.stateVaultId).toBe('vault-1')
    expect(store.loading).toBe(false)
    expect(store.sortedSignals.map((entry) => entry.vault_id)).toEqual([
      'vault-6',
      'vault-4',
      'vault-5',
      'vault-3',
    ])
    expect(polling.resume).toHaveBeenCalledTimes(1)
  })

  it('discards older guard reports after changing targets, vaults or accounts', async () => {
    const store = useEnvoyStore()
    await store.load('vault-1')
    const pending = deferred<unknown>()
    api.scoutRaid.mockReturnValue(pending.promise)
    const first = store.scoutRaid('a')
    expect(store.guardReport).toEqual({ state: 'checking' })
    api.scoutRaid.mockResolvedValueOnce({
      band: 'elite',
      min_power: 300,
      max_power_exclusive: null,
    })
    await store.scoutRaid('b')
    const light = { band: 'light', min_power: null, max_power_exclusive: 75 }
    pending.resolve(light)
    await first
    expect(store.guardReport).toEqual({ state: 'ready', estimate: 'Elite · 300+ power' })
    for (const change of ['vault', 'account']) {
      const next = deferred<unknown>()
      api.scoutRaid.mockReturnValueOnce(next.promise)
      const read = store.scoutRaid('a')
      if (change === 'vault') await store.load('vault-2')
      else store.clearSession()
      next.resolve(light)
      await read
      expect(store.guardReport).toBeNull()
    }
  })

  it('keeps travel reads scoped to the current vault and fetches a result once', async () => {
    const store = useEnvoyStore()
    const late = deferred<Raid[]>()
    api.activeRaids
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce([raid()])
      .mockResolvedValue([])
    const previous = store.start('previous', 'travel')
    await store.start('vault-1', 'travel')
    late.resolve([])
    await previous
    expect(store.travelling).toHaveLength(1)
    expect(api.signals).not.toHaveBeenCalled()
    expect(api.raids).not.toHaveBeenCalled()
    api.raids.mockResolvedValueOnce([raid({ status: 'RESOLVED', outcome: 'attacker' })])
    await store.refresh()
    await store.refresh()
    expect(store.travelling).toHaveLength(0)
    expect(api.raids).toHaveBeenCalledTimes(1)
    await store.start('vault-1')
    expect(api.config).toHaveBeenCalledWith('vault-1')
  })

  it('announces a raid that settled between sweeps, once', async () => {
    const store = useEnvoyStore()
    const toast = useToast()
    toast.toasts.value = []

    api.raids.mockResolvedValueOnce([raid()])
    await store.start('vault-1')
    expect(toast.toasts.value).toHaveLength(0)

    const settled = raid({
      status: 'RESOLVED',
      outcome: 'attacker',
      loot_caps: 100,
      xp_per_survivor: 60,
      loot_item: 'Scrap Metal',
      loot_carrier: 'Ada',
      resolved_at: '2026-01-05T00:30:00Z',
    })
    api.raids.mockResolvedValueOnce([settled])
    await store.refresh()

    expect(toast.toasts.value.map((entry) => entry.message)).toEqual([
      'Raid on Vault 3 won — 100 caps · Scrap Metal (Ada) · +60 XP per survivor',
    ])

    store.announceRaid('vault-1', 'raid-1', 'Repeated stream result')
    expect(toast.toasts.value).toHaveLength(1)
    // The next sweep finds the same result already known: no second announcement.
    api.raids.mockResolvedValueOnce([settled])
    await store.refresh()
    expect(toast.toasts.value).toHaveLength(1)
    store.clearSession()
    store.announceRaid('vault-1', 'raid-1', 'Unread after signing in')
    expect(toast.toasts.value.at(-1)?.message).toBe('Unread after signing in')
  })

  it('puts the most recently active pair above a merely closer stranger', async () => {
    const store = useEnvoyStore()
    api.signals.mockResolvedValue([
      signal({ vault_id: 'vault-7', number: 7, distance: 0.2 }),
      signal({
        vault_id: 'vault-8',
        number: 8,
        distance: 8,
        status: 'ACCORD',
        last_activity: '2026-12-11T12:00:00Z',
      }),
      signal({
        vault_id: 'vault-9',
        number: 9,
        distance: 9,
        status: 'CONTACT',
        last_activity: '2026-12-11T09:00:00Z',
      }),
    ])

    await store.start('vault-1')

    expect(store.sortedSignals.map((entry) => entry.vault_id)).toEqual([
      'vault-8',
      'vault-9',
      'vault-7',
    ])
  })

  it('files a hail and marks that vault as awaiting a reply', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    api.hail.mockResolvedValue(
      filing({ incoming: false, from_vault_id: 'vault-1', to_vault_id: 'vault-2' })
    )

    await expect(store.hail('vault-2')).resolves.toBe(true)

    expect(api.hail).toHaveBeenCalledWith('vault-1', 'vault-2', undefined)
    expect(store.awaitingTargets.has('vault-2')).toBe(true)
    expect(store.filings[0]?.filing_id).toBe('filing-1')
    expect(store.actionError).toBeNull()
  })

  it('surfaces the server reason when a hail is refused with 409', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    api.hail.mockRejectedValue(
      Object.assign(new Error('Conflict'), {
        name: 'ApiError',
        detail: 'You are already in contact with that vault.',
        status: 409,
      })
    )

    await expect(store.hail('vault-2')).resolves.toBe(false)

    expect(store.actionError).toBe('You are already in contact with that vault.')
    expect(store.acting).toBe(false)
  })

  it('answers a filing, drops it from the inbox and re-sweeps the roster', async () => {
    const store = useEnvoyStore()
    api.log.mockResolvedValue([filing({})])
    await store.start('vault-1')
    expect(store.pendingIncomingCount).toBe(1)

    api.respond.mockResolvedValue(
      filing({ status: 'ACCEPTED', responded_at: '2026-01-02T00:00:00Z' })
    )
    // The re-sweep is the authority; point it at the answered log.
    api.log.mockResolvedValue([filing({ status: 'ACCEPTED' })])
    await expect(store.respond('filing-1', true)).resolves.toBe(true)

    expect(api.respond).toHaveBeenCalledWith('vault-1', 'filing-1', true)
    expect(store.pendingIncomingCount).toBe(0)
    expect(store.filings[0]?.status).toBe('ACCEPTED')
    expect(api.signals).toHaveBeenCalledTimes(2)
  })

  it('keeps the last sweep on screen when a poll fails', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    api.signals.mockRejectedValue(new Error('band down'))

    await store.refresh()

    expect(store.signals).toHaveLength(4)
    expect(store.errorMessage).toBe('band down')
  })

  it('clears the busy flag when a new vault load starts under an in-flight action', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    const stale = deferred<EnvoyFiling>()
    api.hail.mockReturnValue(stale.promise)

    const obsolete = store.hail('vault-2')
    expect(store.acting).toBe(true)

    await store.start('vault-2')
    expect(store.acting).toBe(false)

    api.hail.mockResolvedValue(
      filing({ incoming: false, from_vault_id: 'vault-2', to_vault_id: 'vault-4' })
    )
    await expect(store.hail('vault-4')).resolves.toBe(true)

    // The obsolete action cannot report success or clear the new generation's flag.
    stale.resolve(filing({}))
    await expect(obsolete).resolves.toBe(false)
    expect(store.acting).toBe(false)
  })

  it('discards a sweep that started before a hail committed', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')

    const staleSignals = deferred<EnvoySignal[]>()
    const staleLog = deferred<EnvoyFiling[]>()
    api.signals.mockReturnValueOnce(staleSignals.promise)
    api.log.mockReturnValueOnce(staleLog.promise)
    const sweeping = store.refresh()
    expect(store.refreshing).toBe(true)

    api.hail.mockResolvedValue(
      filing({ incoming: false, from_vault_id: 'vault-1', to_vault_id: 'vault-2' })
    )
    await expect(store.hail('vault-2')).resolves.toBe(true)

    staleSignals.resolve([])
    staleLog.resolve([])
    await sweeping

    expect(store.filings.map((entry) => entry.filing_id)).toEqual(['filing-1'])
    expect(store.awaitingTargets.has('vault-2')).toBe(true)
    expect(store.signals).toHaveLength(4)
  })

  it('reports no success when the vault switched during the answer re-sweep', async () => {
    const store = useEnvoyStore()
    api.log.mockResolvedValue([filing({})])
    await store.start('vault-1')

    const sweepSignals = deferred<EnvoySignal[]>()
    const sweepLog = deferred<EnvoyFiling[]>()
    api.signals.mockReturnValueOnce(sweepSignals.promise)
    api.log.mockReturnValueOnce(sweepLog.promise)
    api.respond.mockResolvedValue(filing({ status: 'ACCEPTED' }))
    const answering = store.respond('filing-1', true)
    await flushPromises()
    expect(store.refreshing).toBe(true)

    await store.start('vault-2')
    expect(store.stateVaultId).toBe('vault-2')

    sweepSignals.resolve([])
    sweepLog.resolve([])

    await expect(answering).resolves.toBe(false)
    expect(store.acting).toBe(false)
  })

  it('does not resume polling when stop lands during the first load', async () => {
    const store = useEnvoyStore()
    const firstLoad = deferred<EnvoySignal[]>()
    api.signals.mockReturnValueOnce(firstLoad.promise)

    const starting = store.start('vault-1')
    store.stop()
    firstLoad.resolve([])
    await starting

    expect(polling.resume).not.toHaveBeenCalled()
  })

  it('empties the book when the session ends', async () => {
    const store = useEnvoyStore()
    api.log.mockResolvedValue([filing({})])
    await store.start('vault-1')
    expect(store.filings).toHaveLength(1)

    store.clearSession()

    expect(store.stateVaultId).toBeNull()
    expect(store.signals).toEqual([])
    expect(store.filings).toEqual([])
    expect(store.config).toBeNull()
    expect(store.errorMessage).toBeNull()
  })

  it('discards a load that was in flight when the session ended', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    const lateSignals = deferred<EnvoySignal[]>()
    const lateLog = deferred<EnvoyFiling[]>()
    api.signals.mockReturnValueOnce(lateSignals.promise)
    api.log.mockReturnValueOnce(lateLog.promise)
    const loading = store.start('vault-2')
    expect(store.loading).toBe(true)

    store.clearSession()
    expect(store.loading).toBe(false)

    lateSignals.resolve([signal({ vault_id: 'vault-9', number: 9 })])
    lateLog.resolve([filing({ filing_id: 'late-filing' })])
    await loading

    expect(store.signals).toEqual([])
    expect(store.filings).toEqual([])
    expect(store.stateVaultId).toBeNull()
    expect(store.loading).toBe(false)
    // The dead start() must not restart the band for the next account.
    expect(polling.resume).toHaveBeenCalledTimes(1)
  })

  it('discards a sweep that was in flight when the session ended', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    const lateSignals = deferred<EnvoySignal[]>()
    const lateLog = deferred<EnvoyFiling[]>()
    api.signals.mockReturnValueOnce(lateSignals.promise)
    api.log.mockReturnValueOnce(lateLog.promise)
    const sweeping = store.refresh()
    expect(store.refreshing).toBe(true)

    store.clearSession()
    expect(store.refreshing).toBe(false)

    lateSignals.resolve([signal({ vault_id: 'vault-8', number: 8 })])
    lateLog.resolve([filing({ filing_id: 'late-filing' })])
    await sweeping

    expect(store.signals).toEqual([])
    expect(store.filings).toEqual([])
    expect(store.stateVaultId).toBeNull()
  })

  it('queues a fresh roster read when an answer lands during an in-flight sweep', async () => {
    const store = useEnvoyStore()
    await store.load('vault-1')
    const slowSweep = deferred<EnvoySignal[]>()
    api.signals.mockReturnValueOnce(slowSweep.promise)

    const sweeping = store.refresh()
    api.respond.mockResolvedValue(filing({ status: 'ACCEPTED' }))
    await store.respond('filing-1', true)
    slowSweep.resolve([signal({ status: 'CONTACT', standing: 5 })])
    await sweeping
    await flushPromises()

    // load + the slow sweep + the sweep queued by the answer's own refresh.
    expect(api.signals).toHaveBeenCalledTimes(3)
    expect(store.refreshing).toBe(false)
  })

  it('files a treaty and marks that vault as awaiting an answer', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    api.fileTreaty.mockResolvedValue(
      filing({ kind: 'ACCORD', incoming: false, from_vault_id: 'vault-1', to_vault_id: 'vault-2' })
    )

    await expect(store.fileTreaty('vault-2', 'ACCORD')).resolves.toBe(true)

    expect(api.fileTreaty).toHaveBeenCalledWith('vault-1', 'vault-2', 'ACCORD')
    expect(store.awaitingTargets.has('vault-2')).toBe(true)
    expect(store.filings[0]?.kind).toBe('ACCORD')
    expect(store.actionError).toBeNull()
  })

  it('surfaces the server reason and status when a treaty is refused', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    api.fileTreaty.mockRejectedValue(
      Object.assign(new Error('Conflict'), {
        name: 'ApiError',
        detail: 'A filing is already open with that vault.',
        status: 409,
      })
    )

    await expect(store.fileTreaty('vault-2', 'COMPACT')).resolves.toBe(false)

    expect(store.actionError).toBe('A filing is already open with that vault.')
    expect(store.actionErrorStatus).toBe(409)
    expect(store.acting).toBe(false)
  })

  it('refuses to start an action while another one is in flight', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    const pending = deferred<EnvoyFiling>()
    api.hail.mockReturnValue(pending.promise)

    const hailing = store.hail('vault-2')
    expect(store.acting).toBe(true)
    await expect(store.fileTreaty('vault-3', 'ACCORD')).resolves.toBe(false)
    expect(api.fileTreaty).not.toHaveBeenCalled()

    pending.resolve(filing({}))
    await hailing
  })

  it('waits for the declaration to land before the roster shows WAR', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    const pending = deferred<EnvoyRelation>()
    api.declareWar.mockReturnValue(pending.promise)
    api.signals.mockResolvedValue([
      signal({ vault_id: 'vault-3', number: 3, status: 'WAR', standing: -25, war_days: 0 }),
    ])

    const declaring = store.declareWar('vault-3')
    await flushPromises()

    // A declaration is a fact only once the server answers: no optimistic status write.
    expect(store.signals.find((entry) => entry.vault_id === 'vault-3')?.status).toBe('CONTACT')
    expect(store.acting).toBe(true)

    pending.resolve(relation({ vault_id: 'vault-3' }))
    await expect(declaring).resolves.toBe(true)

    expect(api.declareWar).toHaveBeenCalledWith('vault-1', 'vault-3')
    expect(store.signals.find((entry) => entry.vault_id === 'vault-3')?.status).toBe('WAR')
    expect(api.signals).toHaveBeenCalledTimes(2)
    expect(store.acting).toBe(false)
  })

  it('drops a declaration that lands after the vault switched', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    const late = deferred<EnvoyRelation>()
    api.declareWar.mockReturnValue(late.promise)
    const declaring = store.declareWar('vault-3')

    await store.start('vault-2')
    late.resolve(relation({ vault_id: 'vault-3' }))

    await expect(declaring).resolves.toBe(false)
    // One load per vault; the stale declaration must not sweep for the live vault.
    expect(api.signals).toHaveBeenCalledTimes(2)
    expect(store.stateVaultId).toBe('vault-2')
    expect(store.acting).toBe(false)
    expect(store.actionError).toBeNull()
  })

  it('surfaces the server reason when a declaration is refused', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    api.declareWar.mockRejectedValue(
      Object.assign(new Error('Bad Request'), {
        name: 'ApiError',
        detail: 'You have never met that vault.',
        status: 400,
      })
    )

    await expect(store.declareWar('vault-9')).resolves.toBe(false)

    expect(store.actionError).toBe('You have never met that vault.')
    expect(store.actionErrorStatus).toBe(400)
    expect(api.signals).toHaveBeenCalledTimes(1)
  })

  it('launches a raid and re-sweeps the field', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    api.launchRaid.mockResolvedValue(raid())
    api.raids.mockResolvedValue([raid()])
    api.signals.mockResolvedValue([
      signal({ vault_id: 'vault-3', number: 3, status: 'WAR', upkeep_per_day: 60, war_days: 21 }),
    ])

    const sent = await store.postRaid('vault-3', ['d1', 'd2'])

    expect(api.launchRaid).toHaveBeenCalledWith('vault-1', 'vault-3', ['d1', 'd2'])
    expect(sent?.raid_id).toBe('raid-1')
    expect(store.raids[0]?.raid_id).toBe('raid-1')
    expect(api.signals).toHaveBeenCalledTimes(2)
    expect(store.signals[0]?.upkeep_per_day).toBe(60)
    expect(store.actionError).toBeNull()
    expect(store.acting).toBe(false)
  })

  it('surfaces the server reason and leaves the field intact when a raid is refused', async () => {
    const store = useEnvoyStore()
    await store.start('vault-1')
    api.launchRaid.mockRejectedValue(
      Object.assign(new Error('Conflict'), {
        name: 'ApiError',
        detail: 'Raids are only legal at war.',
        status: 409,
      })
    )

    await expect(store.postRaid('vault-3', ['d1', 'd2'])).resolves.toBeNull()

    expect(store.actionError).toBe('Raids are only legal at war.')
    expect(store.actionErrorStatus).toBe(409)
    expect(store.raids).toEqual([])
    expect(store.signals).toHaveLength(4)
    expect(api.signals).toHaveBeenCalledTimes(1)
    expect(store.acting).toBe(false)
  })
})
