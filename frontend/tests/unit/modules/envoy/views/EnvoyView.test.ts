import { beforeEach, describe, expect, it, vi, type Mock } from 'vite-plus/test'
import { createIconifyMock, createToastMock } from '../../../helpers/mocks'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import TerminalConfirmation from '@/core/components/common/TerminalConfirmation.vue'
import EnvoyDispatchDialog from '@/modules/envoy/components/EnvoyDispatchDialog.vue'
import SignalList from '@/modules/envoy/components/SignalList.vue'
import { useVaultStore, type VaultWithNumbers } from '@/modules/vault/stores/vault'
import RaidDialog from '@/modules/envoy/components/RaidDialog.vue'
import EnvoyView from '@/modules/envoy/views/EnvoyView.vue'
import type { EnvoyConfig, EnvoyFiling, EnvoySignal, Raid } from '@/modules/envoy/models/envoy'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'

const api = vi.hoisted(() => ({
  defence: vi.fn(),
  signals: vi.fn(),
  hail: vi.fn(),
  fileTreaty: vi.fn(),
  declareWar: vi.fn(),
  launchRaid: vi.fn(),
  scoutRaid: vi.fn(),
  raids: vi.fn(),
  respond: vi.fn(),
  log: vi.fn(),
  config: vi.fn(),
}))
const getDwellers = vi.hoisted(() => vi.fn())
const mockToast = createToastMock()
interface FlagsMock {
  loaded: boolean
  vaultDiplomacy: boolean
  fetchFlags: Mock
}
const flagsState = vi.hoisted(() => ({ store: null as unknown as FlagsMock }))

vi.mock('@iconify/vue/offline', () => createIconifyMock())
vi.mock('@/core/composables/useToast', () => ({ useToast: () => mockToast }))
// Reactive: the terminal branches on `loaded`, so a plain object would freeze the render.
vi.mock('@/core/stores/featureFlags', async () => {
  const { reactive } = await import('vue')
  const store = reactive({ loaded: true, vaultDiplomacy: true, fetchFlags: vi.fn() })
  flagsState.store = store
  return { useFeatureFlagsStore: () => store }
})
vi.mock('@/modules/envoy/services/envoyService', () => ({ envoyService: api }))
vi.mock('@/modules/dwellers/services/dwellerService', () => ({ getDwellersByVault: getDwellers }))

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

const reachable: EnvoySignal = {
  vault_id: 'vault-2',
  number: 7,
  owner_username: 'ada',
  status: 'UNMET',
  standing: 0,
  distance: 1.2,
  can_hail: true,
  incoming_hail: false,
  trade_locked: false,
  upkeep_per_day: 0,
}

const met: EnvoySignal = { ...reachable, status: 'CONTACT', can_hail: false }

const atWar: EnvoySignal = {
  ...reachable,
  status: 'WAR',
  standing: -25,
  can_hail: false,
  war_days: 6,
  upkeep_per_day: 40,
}

function dweller(id: string, name: string): DwellerShort {
  return {
    id,
    first_name: name,
    last_name: '',
    level: 5,
    status: 'idle',
    age_group: 'adult',
    health: 100,
    combat_power: 20,
  } as DwellerShort
}

const raidParty = [dweller('d1', 'Ada'), dweller('d2', 'Bram'), dweller('d3', 'Cora')]

const postedRaid: Raid = {
  raid_id: 'raid-1',
  attacker_vault_id: 'vault-1',
  defender_vault_id: 'vault-2',
  target_vault_id: 'vault-2',
  target_number: 7,
  target_name: 'Vault 007',
  incoming: false,
  status: 'TRAVELLING',
  resolves_at: '2026-01-05T00:00:00Z',
  outcome: null,
  loot_caps: 0,
  xp_per_survivor: 0,
  loot_item: null,
  casualties: [],
  created_at: '2026-01-04T00:00:00Z',
  resolved_at: null,
}

const pendingHail: EnvoyFiling = {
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
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

/** A real router: the vault switch has to move `route.params.id`, a plain mock cannot. */
async function mountView(vault = 'vault-1') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/vault/:id', component: { template: '<div />' } }],
  })
  await router.push(`/vault/${vault}`)
  await router.isReady()
  const wrapper = mount(EnvoyView, {
    global: {
      plugins: [router],
      stubs: {
        Teleport: { template: '<div><slot /></div>' },
        VaultPageShell: { template: '<main><slot /></main>' },
        PageHeader: {
          props: ['title', 'subtitle'],
          template:
            '<header><h1>{{ title }}</h1><p>{{ subtitle }}</p><slot name="actions" /></header>',
        },
      },
    },
  })
  return { wrapper, router }
}

describe('EnvoyView', () => {
  let flags: FlagsMock

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    flags = flagsState.store
    flags.loaded = true
    flags.vaultDiplomacy = true
    flags.fetchFlags.mockReset()
    api.signals.mockResolvedValue([reachable])
    api.log.mockResolvedValue([pendingHail])
    api.config.mockResolvedValue(CONFIG)
    api.raids.mockResolvedValue([])
    api.defence.mockResolvedValue({ room_name: null, guards: [], total_power: 0 })
    getDwellers.mockResolvedValue(raidParty)
  })

  it('renders the terminal header, its five tabs and the inbox count', async () => {
    const { wrapper } = await mountView()
    await flushPromises()

    expect(wrapper.text()).toContain('RADIO RELAY')
    expect(wrapper.text()).toContain('Find players, exchange hails and send holotapes')
    const tabs = wrapper.findAll('button').map((button) => button.text())
    for (const label of ['SIGNALS', 'RAIDS', 'INBOX', 'LOG']) {
      expect(tabs.some((text) => text.startsWith(label))).toBe(true)
    }
    expect(wrapper.text()).toContain('VAULT 7')
    expect(wrapper.findAll('[data-slot="badge"]').map((badge) => badge.text())).toContain('1')
    expect(api.config).toHaveBeenCalledWith('vault-1')
    expect(flags.fetchFlags).not.toHaveBeenCalled()
  })

  it('checks the next defence on opening Raids and keeps the log usable through a retry', async () => {
    api.defence
      .mockResolvedValueOnce({
        room_name: 'Diner',
        guards: [
          { dweller_id: 'a', name: 'Ada', power: 30 },
          { dweller_id: 'b', name: 'Bram', power: 21.5 },
        ],
        total_power: 51.5,
      })
      .mockRejectedValueOnce(new Error('Signal lost'))
    const { wrapper } = await mountView()
    await flushPromises()
    expect(api.defence).not.toHaveBeenCalled()
    await wrapper.findAll('[aria-label*="open"]')[1]!.trigger('click')
    await flushPromises()
    expect(api.defence).toHaveBeenCalledWith('vault-1')
    const panel = wrapper.get('[aria-labelledby="defence-title"]')
    expect(panel.text()).toContain('Diner')
    expect(panel.text()).toContain('Ada')
    expect(panel.text()).toContain('21.5 power')
    expect(panel.text()).toContain('51.5 total power')
    expect(panel.text()).toContain('Guards and their power are fixed at launch')
    expect(panel.text()).toContain('healing guards before the raid arrives')
    await panel.get('button').trigger('click')
    await flushPromises()
    expect(panel.text()).toContain('Signal lost')
    expect(wrapper.text()).toContain('RAIDS ON RECORD')
    await panel.get('button').trigger('click')
    await flushPromises()
    expect(panel.text()).toContain('Assign an adult')
    expect(panel.text()).not.toContain('Ada')
  })

  it('counts what the terminal is holding and opens the section that owns the number', async () => {
    api.signals.mockResolvedValue([
      { ...reachable, vault_id: 'vault-2', status: 'WAR', standing: -25 },
      { ...reachable, vault_id: 'vault-3', number: 9, status: 'ACCORD', standing: 30 },
    ])
    api.raids.mockResolvedValue([postedRaid])
    const { wrapper } = await mountView()
    await flushPromises()

    const counters = wrapper.findAll('[aria-label*="open"]')
    expect(counters.map((counter) => counter.text())).toEqual([
      'INBOX1',
      'IN FIELD1',
      'WAR1',
      'PACTS1',
    ])

    await counters[1]!.trigger('click')
    await flushPromises()
    const selected = wrapper
      .findAll('[role="tab"]')
      .find((tab) => tab.attributes('aria-selected') === 'true')
    expect(selected?.text()).toContain('RAIDS')
  })

  it('has no refresh button: the page polls, so the counters carry the state', async () => {
    const { wrapper } = await mountView()
    await flushPromises()

    expect(wrapper.findAll('button').some((button) => button.text().includes('Refresh'))).toBe(
      false
    )
  })

  it('renders TERMINAL OFFLINE with the reason when diplomacy is off', async () => {
    flags.vaultDiplomacy = false
    const { wrapper } = await mountView()
    await flushPromises()

    expect(wrapper.text()).toContain('TERMINAL OFFLINE')
    expect(wrapper.text()).toContain('Vault diplomacy is disabled on this server')
    expect(wrapper.findAll('button').some((button) => button.text() === 'SIGNALS')).toBe(false)
    expect(api.signals).not.toHaveBeenCalled()
  })

  it('retries a failed flag fetch on the next sweep instead of tuning forever', async () => {
    flags.loaded = false
    flags.vaultDiplomacy = false
    const { wrapper } = await mountView()
    await flushPromises()

    expect(flags.fetchFlags).toHaveBeenCalledTimes(1)
    expect(api.signals).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Tuning the emergency band')

    flags.fetchFlags.mockImplementation(async () => {
      flags.loaded = true
      flags.vaultDiplomacy = true
    })
    const retry = wrapper.findAll('button').find((button) => button.text().includes('Retry sweep'))
    await retry!.trigger('click')
    await flushPromises()

    expect(flags.fetchFlags).toHaveBeenCalledTimes(2)
    expect(api.signals).toHaveBeenCalledWith('vault-1')
    expect(wrapper.text()).toContain('VAULT 7')
  })

  it('keeps the response dialog open with the store reason when the answer fails', async () => {
    api.respond.mockRejectedValue(
      Object.assign(new Error('Server Error'), {
        name: 'ApiError',
        detail: 'The band dropped the answer.',
        status: 500,
      })
    )
    const { wrapper } = await mountView()
    await flushPromises()

    // The roster answers by vault; the store resolves which pending hail that is.
    wrapper.findComponent(SignalList).vm.$emit('respond', reachable, true)
    await flushPromises()
    const dialog = wrapper.findComponent(TerminalConfirmation)
    expect(dialog.props('open')).toBe(true)

    dialog.vm.$emit('confirm')
    await flushPromises()

    expect(dialog.props('open')).toBe(true)
    expect(wrapper.text()).toContain('The band dropped the answer.')
  })

  it('clears both pending dialogs when the vault changes', async () => {
    const { wrapper, router } = await mountView()
    await flushPromises()

    wrapper.findComponent(SignalList).vm.$emit('hail', reachable)
    wrapper.findComponent(SignalList).vm.$emit('respond', reachable, true)
    await flushPromises()
    expect(wrapper.findComponent(EnvoyDispatchDialog).props('signal')).toEqual(reachable)
    expect(wrapper.findComponent(TerminalConfirmation).props('open')).toBe(true)

    await router.push('/vault/vault-2')
    await flushPromises()

    expect(wrapper.findComponent(EnvoyDispatchDialog).props('signal')).toBeNull()
    expect(wrapper.findComponent(TerminalConfirmation).props('open')).toBe(false)
    expect(api.signals).toHaveBeenCalledWith('vault-2')
  })

  it('closes a stale offer, names the server reason and re-reads the tray', async () => {
    api.respond.mockRejectedValue(
      Object.assign(new Error('Conflict'), {
        name: 'ApiError',
        detail: 'That filing is no longer open.',
        status: 409,
      })
    )
    const { wrapper } = await mountView()
    await flushPromises()
    const sweepsBefore = api.signals.mock.calls.length

    wrapper.findComponent(SignalList).vm.$emit('respond', reachable, true)
    await flushPromises()
    const dialog = wrapper.findComponent(TerminalConfirmation)
    dialog.vm.$emit('confirm')
    await flushPromises()

    expect(mockToast.error).toHaveBeenCalledWith('That filing is no longer open.')
    // The offer is dead: the dialog closes and the tray is read again instead of hanging open.
    expect(dialog.props('open')).toBe(false)
    expect(api.signals.mock.calls.length).toBe(sweepsBefore + 1)
  })

  it('confirms a war declaration by naming its price before the store files it', async () => {
    api.signals.mockResolvedValue([met])
    api.declareWar.mockResolvedValue({
      vault_id: 'vault-2',
      status: 'WAR',
      standing: -25,
      status_since: '2026-01-02T00:00:00Z',
      war_started_at: '2026-01-02T00:00:00Z',
      ceasefire_until: null,
    })
    const { wrapper } = await mountView()
    await flushPromises()

    wrapper.findComponent(SignalList).vm.$emit('declare', met)
    await flushPromises()

    const confirmations = wrapper.findAllComponents(TerminalConfirmation)
    const warDialog = confirmations[confirmations.length - 1]
    expect(warDialog.props('open')).toBe(true)
    expect(warDialog.props('message')).toContain('standing by 25')
    expect(warDialog.props('message')).toContain('10 caps per day')
    expect(api.declareWar).not.toHaveBeenCalled()

    warDialog.vm.$emit('confirm')
    await flushPromises()

    expect(api.declareWar).toHaveBeenCalledWith('vault-1', 'vault-2')
    expect(mockToast.success).toHaveBeenCalledWith('War declared on VAULT 7')
    expect(warDialog.props('open')).toBe(false)
  })

  it('opens the treaty dialog with the configured upkeep and files the rung', async () => {
    api.signals.mockResolvedValue([met])
    api.fileTreaty.mockResolvedValue({
      ...pendingHail,
      filing_id: 'filing-accord',
      kind: 'ACCORD',
      incoming: false,
      from_vault_id: 'vault-1',
      to_vault_id: 'vault-2',
    })
    const { wrapper } = await mountView()
    await flushPromises()

    wrapper.findComponent(SignalList).vm.$emit('propose', met, 'ACCORD')
    await flushPromises()

    const dialog = wrapper
      .findAllComponents(EnvoyDispatchDialog)
      .find((candidate) => (candidate.props('offer') as { variant: string }).variant === 'treaty')!
    expect(dialog.props('open')).toBe(true)
    // The accord price comes from the server config, not a client constant.
    expect(dialog.props('offer')).toMatchObject({
      variant: 'treaty',
      kind: 'ACCORD',
      upkeepPerDay: 300,
    })

    dialog.vm.$emit('confirm')
    await flushPromises()

    expect(api.fileTreaty).toHaveBeenCalledWith('vault-1', 'vault-2', 'ACCORD')
    expect(mockToast.success).toHaveBeenCalledWith('ACCORD filed with VAULT 7')
    expect(dialog.props('open')).toBe(false)
  })

  it('waits for the routed vault before labelling casualties or offering a launch', async () => {
    const vaults = useVaultStore()
    vaults.activeVaultId = 'other'
    vaults.loadedVaults.other = { id: 'other', vault_mode: 'standard' } as VaultWithNumbers
    api.raids.mockResolvedValue([{ ...postedRaid, status: 'RESOLVED', casualties: ['Ada'] }])
    const { wrapper } = await mountView()
    await flushPromises()
    wrapper.findComponent(SignalList).vm.$emit('raid', atWar)
    await flushPromises()
    const opened = wrapper.findComponent(RaidDialog).props('open')
    await wrapper.findAll('[aria-label*="open"]')[1]!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Casualties: Ada')
    expect(opened).toBe(false)
    vaults.loadedVaults['vault-1'] = { id: 'vault-1', vault_mode: 'survival' } as VaultWithNumbers
    await flushPromises()
    expect(wrapper.text()).toContain('Lost: Ada')
  })

  it('opens the raid dialog with the living roster and sends the party', async () => {
    useVaultStore().loadedVaults['vault-1'] = {
      id: 'vault-1',
      vault_mode: 'standard',
    } as VaultWithNumbers
    api.signals.mockResolvedValue([atWar])
    api.scoutRaid.mockResolvedValueOnce({ band: 'steady', min_power: 75, max_power_exclusive: 175 })
    api.launchRaid.mockResolvedValue(postedRaid)
    const { wrapper } = await mountView()
    await flushPromises()

    wrapper.findComponent(SignalList).vm.$emit('raid', atWar)
    await flushPromises()

    const dialog = wrapper.findComponent(RaidDialog)
    expect(dialog.props('open')).toBe(true)
    expect(api.scoutRaid).toHaveBeenCalledWith('vault-1', 'vault-2')
    expect(dialog.text()).toContain('Guard estimate · Steady · 75 to under 175 power')
    expect(dialog.props('roster')).toHaveLength(3)
    expect(dialog.props('durationMinutes')).toBe(30)
    expect(api.launchRaid).not.toHaveBeenCalled()

    dialog.vm.$emit('confirm', ['d1', 'd3'])
    await flushPromises()

    expect(api.launchRaid).toHaveBeenCalledWith('vault-1', 'vault-2', ['d1', 'd3'])
    expect(mockToast.success).toHaveBeenCalledWith('Raid sent to VAULT 7 — back in 30 minutes')
    expect(dialog.props('open')).toBe(false)
  })

  it('offers only raid-ready dwellers in the raid party roster', async () => {
    useVaultStore().loadedVaults['vault-1'] = {
      id: 'vault-1',
      vault_mode: 'standard',
    } as VaultWithNumbers
    api.signals.mockResolvedValue([atWar])
    api.scoutRaid.mockResolvedValueOnce({ band: 'steady', min_power: 75, max_power_exclusive: 175 })
    getDwellers.mockResolvedValue([
      dweller('d1', 'Ada'),
      { ...dweller('d2', 'Child'), age_group: 'child' },
      { ...dweller('d3', 'Hurt'), health: 0 },
      { ...dweller('d4', 'Away'), status: 'raiding' },
    ])
    const { wrapper } = await mountView()
    await flushPromises()

    wrapper.findComponent(SignalList).vm.$emit('raid', atWar)
    await flushPromises()

    expect(
      wrapper
        .findComponent(RaidDialog)
        .props('roster')
        .map((entry: DwellerShort) => entry.id)
    ).toEqual(['d1'])
  })

  it.each([
    [404, 'No report for this vault yet.'],
    [409, 'Shielded for 2 h.'],
  ])('separates unavailable scouting (%i) from power estimates', async (status, expected) => {
    useVaultStore().loadedVaults['vault-1'] = {
      id: 'vault-1',
      vault_mode: 'standard',
    } as VaultWithNumbers
    api.signals.mockResolvedValue([atWar])
    api.scoutRaid.mockRejectedValueOnce(
      Object.assign(new Error('Unavailable'), {
        name: 'ApiError',
        status,
        detail: status === 409 ? expected : 'Not found',
      })
    )
    const { wrapper } = await mountView()
    await flushPromises()
    wrapper.findComponent(SignalList).vm.$emit('raid', atWar)
    await flushPromises()
    const dialog = wrapper.findComponent(RaidDialog)
    expect(dialog.text()).toContain(`Scouting unavailable · ${expected}`)
    expect(dialog.text()).not.toContain('Guard estimate')
    expect(dialog.props('error')).toBeNull()
  })

  it('keeps the raid dialog open with the store reason when the raid is refused', async () => {
    useVaultStore().loadedVaults['vault-1'] = {
      id: 'vault-1',
      vault_mode: 'standard',
    } as VaultWithNumbers
    api.signals.mockResolvedValue([atWar])
    api.scoutRaid.mockRejectedValueOnce(new Error('Offline'))
    api.launchRaid.mockRejectedValue(
      Object.assign(new Error('Conflict'), {
        name: 'ApiError',
        detail: 'Raids are only legal at war.',
        status: 409,
      })
    )
    const { wrapper } = await mountView()
    await flushPromises()

    wrapper.findComponent(SignalList).vm.$emit('raid', atWar)
    await flushPromises()
    const dialog = wrapper.findComponent(RaidDialog)

    dialog.vm.$emit('confirm', ['d1'])
    await flushPromises()

    expect(dialog.props('open')).toBe(true)
    expect(dialog.text()).toContain(
      'Scouting unavailable · Could not reach the scouts. Try again later.'
    )
    expect(dialog.text()).not.toContain('Guard estimate')
    expect(dialog.props('error')).toBe('Raids are only legal at war.')
    expect(wrapper.text()).toContain('Raids are only legal at war.')
    expect(mockToast.success).not.toHaveBeenCalled()
  })

  it('does not start the terminal when the view unmounts while the flags load', async () => {
    flags.loaded = false
    const flagFetch = deferred<void>()
    flags.fetchFlags.mockReturnValueOnce(flagFetch.promise)
    const { wrapper } = await mountView()

    wrapper.unmount()
    flagFetch.resolve()
    await flushPromises()

    // A sweep that outlives the view must not re-arm the poller behind it.
    expect(api.signals).not.toHaveBeenCalled()
  })
})
