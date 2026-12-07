import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { createIconifyMock, createToastMock } from '../helpers/mocks'
import VaultRaidsView from '@/modules/pvp/views/VaultRaidsView.vue'
import { useVaultStore } from '@/modules/vault/stores/vault'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import type { PvpDuel } from '@/modules/pvp/services/pvpDuelService'

const route = reactive({ params: { id: 'vault-a' }, query: {} as Record<string, string> })
const api = vi.hoisted(() => ({
  list: vi.fn(),
  current: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  accept: vi.fn(),
}))
const getDwellers = vi.hoisted(() => vi.fn())

vi.mock('vue-router', async () => ({
  ...(await vi.importActual('vue-router')),
  useRoute: () => route,
}))
vi.mock('@iconify/vue/offline', () => createIconifyMock())
vi.mock('@/core/composables/useToast', () => ({ useToast: () => createToastMock() }))
vi.mock('@/modules/pvp/services/pvpDuelService', () => ({ pvpDuelService: api }))
vi.mock('@/modules/dwellers/services/dwellerService', () => ({ getDwellersByVault: getDwellers }))

function dweller(id: string, name: string): DwellerShort {
  return {
    id,
    first_name: name,
    last_name: '',
    level: 5,
    status: 'idle',
    combat_power: 20,
  } as DwellerShort
}

const roster = ['Ada', 'Bram', 'Cora', 'Dax'].map((name, index) => dweller(`d${index + 1}`, name))
const otherRoster = [dweller('x1', 'Xena')]
const party = {
  vault_name: 'Vault 7',
  party_size: 1,
  member_names: ['Ada'],
  power_band: 'light',
}
const posted = {
  duel_id: 'duel-open',
  status: 'OPEN',
  outcome: null,
  challenger_vault_id: 'vault-a',
  defender_vault_id: null,
  challenger_party: party,
  defender_party: null,
  journal: null,
  created_at: '2026-01-01T00:00:00Z',
  accepted_at: null,
  expires_at: '2026-01-02T00:00:00Z',
} as PvpDuel
const settled = {
  ...posted,
  duel_id: 'duel-settled',
  status: 'ACCEPTED',
  outcome: 'defender',
  defender_vault_id: 'vault-b',
  defender_party: { ...party, vault_name: 'Vault 8' },
  journal: [{ round_seq: 1, message: 'Vault 8 wins.' }],
} as PvpDuel
const boardEntry = {
  duel_id: 'duel-settled',
  challenger_vault_name: 'Vault 7',
  party_size: 1,
  member_names: ['Ada'],
  power_band: 'light',
  stake_caps: 0,
  expires_at: '2026-01-02T00:00:00Z',
}

function mountView() {
  return mount(VaultRaidsView, {
    global: {
      stubs: {
        VaultPageShell: { template: '<main><slot /></main>' },
        PageHeader: {
          props: ['title'],
          template: '<header><h1>{{ title }}</h1><slot name="actions" /></header>',
        },
      },
    },
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => (resolve = settle))
  return { promise, resolve }
}

async function mountLoaded() {
  const wrapper = mountView()
  await flushPromises()
  return wrapper
}

function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

describe('VaultRaidsView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    route.params.id = 'vault-a'
    route.query = {}
    const vaultStore = useVaultStore()
    vaultStore.vaults = [
      { id: 'vault-a', number: 7 },
      { id: 'vault-b', number: 8 },
    ] as typeof vaultStore.vaults
    getDwellers.mockResolvedValue(roster)
    api.list.mockResolvedValue([boardEntry])
    api.current.mockResolvedValue(null)
    api.get.mockResolvedValue(settled)
    api.post.mockResolvedValue(posted)
    api.accept.mockResolvedValue(settled)
  })

  it('loads the roster, board and current challenge with a default party', async () => {
    const wrapper = await mountLoaded()

    expect(api.list).toHaveBeenCalledWith('vault-a')
    expect(api.current).toHaveBeenCalledWith('vault-a')
    expect(wrapper.text()).toContain('Duel Board')
    expect(wrapper.text()).toContain('Vault 7')
    expect(wrapper.text()).toContain('Ada')
    expect(wrapper.text()).toContain('3 / 3 selected')
    expect(button(wrapper, 'Dax').attributes('disabled')).toBeDefined()
  })

  it('posts the selected party and shows the open challenge', async () => {
    const wrapper = await mountLoaded()
    await button(wrapper, 'Bram').trigger('click')
    await button(wrapper, 'Dax').trigger('click')
    await button(wrapper, 'Post challenge').trigger('click')
    await flushPromises()

    expect(api.post).toHaveBeenCalledWith('vault-a', ['d1', 'd3', 'd4'])
    expect(wrapper.text()).toContain('Your open challenge')
    expect(button(wrapper, 'Post challenge').attributes('disabled')).toBeDefined()
  })

  it('accepts a board challenge and renders the authoritative replay', async () => {
    const wrapper = await mountLoaded()
    await button(wrapper, 'Accept').trigger('click')
    await flushPromises()

    expect(api.accept).toHaveBeenCalledWith('vault-a', 'duel-settled', ['d1', 'd2', 'd3'])
    expect(wrapper.text()).toContain('Vault 8 wins')
    expect(wrapper.text()).toContain('Result and round-by-round replay from the server.')
    expect(wrapper.text()).toContain('No challenges are waiting')
  })

  it('shows the stake on a board entry that wagers caps', async () => {
    api.list.mockResolvedValue([{ ...boardEntry, stake_caps: 500 }])
    const wrapper = await mountLoaded()

    // The amount is the challenger's escrow as the board reports it, not a client guess.
    expect(wrapper.text()).toContain('STAKES 500 CAPS')
  })

  it('leaves an exhibition entry looking exactly as it did without a stake', async () => {
    const wrapper = await mountLoaded()

    expect(wrapper.text()).toContain('Vault 7')
    expect(wrapper.text()).not.toContain('STAKES')
  })

  it('restores the server-owned open challenge on any device', async () => {
    api.current.mockResolvedValue(posted)
    const wrapper = await mountLoaded()

    expect(api.current).toHaveBeenCalledWith('vault-a')
    expect(api.get).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Your open challenge')
  })

  it('opens a duel linked from a notification', async () => {
    route.query = { duel: 'duel-settled' }
    const wrapper = await mountLoaded()

    expect(api.get).toHaveBeenCalledWith('vault-a', 'duel-settled')
    expect(wrapper.text()).toContain('Vault 8 wins')
  })

  it('ignores a delayed duel read from the previous vault', async () => {
    route.query = { duel: 'duel-settled' }
    const duel = deferred<PvpDuel>()
    api.get.mockImplementation(() => duel.promise)
    const wrapper = await mountLoaded()
    await vi.waitFor(() => expect(api.get).toHaveBeenCalled())
    route.params.id = 'vault-b'
    route.query = {}
    await flushPromises()
    duel.resolve(settled)
    await flushPromises()

    expect(wrapper.text()).not.toContain('Vault 8 wins')
  })

  it('does not apply a posted challenge after the vault changes', async () => {
    const post = deferred<PvpDuel>()
    api.post.mockImplementation(() => post.promise)
    const wrapper = await mountLoaded()
    await button(wrapper, 'Post challenge').trigger('click')
    route.params.id = 'vault-b'
    await flushPromises()
    post.resolve(posted)
    await flushPromises()

    expect(wrapper.text()).not.toContain('Your open challenge')
    expect(button(wrapper, 'Post challenge').attributes('disabled')).toBeUndefined()
  })

  it('ignores a roster response from the previous vault', async () => {
    const first = deferred<DwellerShort[]>()
    getDwellers.mockImplementation((id: string) =>
      id === 'vault-a' ? first.promise : Promise.resolve(otherRoster)
    )
    const wrapper = mountView()
    route.params.id = 'vault-b'
    await flushPromises()
    first.resolve(roster)
    await flushPromises()

    expect(wrapper.text()).toContain('Xena')
    expect(wrapper.text()).not.toContain('Bram')
  })

  it('does not let a superseded load hide the newer board behind an error', async () => {
    const staleList = deferred<(typeof boardEntry)[]>()
    api.list.mockImplementationOnce(() => staleList.promise).mockResolvedValue([boardEntry])
    const wrapper = mountView()
    await flushPromises()

    // A newer load (refresh) overtakes the pending one and succeeds.
    await (wrapper.vm as unknown as { load: () => Promise<void> }).load()
    await flushPromises()
    expect(wrapper.text()).toContain('Vault 7')

    // The superseded store load reports `false`; that is not a board failure.
    staleList.resolve([boardEntry])
    await flushPromises()

    expect(wrapper.text()).toContain('Vault 7')
    expect(wrapper.text()).not.toContain('The duel board could not be loaded')
  })

  it('offers a retry instead of the empty-board copy when the load fails', async () => {
    api.list.mockRejectedValueOnce(new Error('boom'))
    const wrapper = await mountLoaded()

    expect(wrapper.text()).toContain('The duel board could not be loaded')
    expect(wrapper.text()).not.toContain('No challenges are waiting')

    const callsBeforeRetry = api.list.mock.calls.length
    await wrapper.get('button[aria-label="Retry loading the duel board"]').trigger('click')
    await flushPromises()

    expect(api.list.mock.calls.length).toBeGreaterThan(callsBeforeRetry)
    expect(wrapper.text()).toContain('Vault 7')
    expect(wrapper.text()).not.toContain('The duel board could not be loaded')
  })
})
