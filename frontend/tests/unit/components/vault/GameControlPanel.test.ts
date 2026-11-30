import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock, createToastMock } from '../../helpers/mocks'
import { flushPromises, mount } from '@vue/test-utils'
import GameControlPanel from '@/modules/vault/components/shell/GameControlPanel.vue'

const vaultStore = {
  gameState: null,
  isLoading: false,
  loadedVaults: {} as Record<string, { vault_mode: string }>,
  fetchGameState: vi.fn(),
  startResourcePolling: vi.fn(),
  stopResourcePolling: vi.fn(),
  pauseVault: vi.fn(),
  resumeVault: vi.fn(),
}

const roomStore = {
  rooms: [] as { name: string }[],
}

const authStore = {
  token: 'test-token',
  user: { is_superuser: true },
}

const incidentStore = {
  spawnDebugIncident: vi.fn(),
}

const fetchRadioNews = vi.fn()
const mockToast = createToastMock()

vi.mock('@/modules/vault/stores/vault', () => ({ useVaultStore: () => vaultStore }))
vi.mock('@/modules/rooms/stores/room', () => ({ useRoomStore: () => roomStore }))
vi.mock('@/modules/auth/stores/auth', () => ({ useAuthStore: () => authStore }))
vi.mock('@/modules/combat/stores/incident', () => ({ useIncidentStore: () => incidentStore }))
vi.mock('@/modules/radio-news/api/radioNews', () => ({
  fetchRadioNews: (vaultId: string) => fetchRadioNews(vaultId),
  regenerateRadioNews: vi.fn(),
}))
vi.mock('@/core/composables/useToast', () => ({ useToast: () => mockToast }))
vi.mock('@/core/utils/errorHandler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/core/utils/errorHandler')>()),
  handleStoreError: vi.fn(),
}))
vi.mock('@iconify/vue', () => createIconifyMock({ template: '<span />', props: [] }))

const broadcast = {
  id: 'broadcast-1',
  title: 'Vault 101 Evening News',
  script: 'All systems nominal.',
  audio_url: null,
  trigger: 'daily',
  created_at: new Date().toISOString(),
}

describe('GameControlPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vaultStore.loadedVaults = {}
    roomStore.rooms = []
  })

  it('keeps pause and spawn controls inside the panel box', () => {
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })
    const panel = wrapper.find('div')

    expect(panel.classes()).toContain('flex-nowrap')
    expect(panel.classes()).toContain('overflow-x-auto')
    expect(panel.classes()).toContain('max-w-[calc(100vw-2rem)]')
    expect(panel.classes()).toContain('fixed')
    expect(panel.classes()).toContain('left-1/2')
    expect(panel.classes()).toContain('-translate-x-1/2')
    expect(panel.classes()).not.toContain('right-4')
    expect(wrapper.find('.game-control-actions').exists()).toBe(true)
    expect(wrapper.find('.game-control-actions').classes()).toContain('flex-nowrap')
  })

  it('keeps the incident spawners behind a closed dropdown', () => {
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })

    expect(wrapper.find('.admin-incident-trigger').exists()).toBe(true)
    expect(wrapper.findAll('.admin-incident-button')).toHaveLength(0)
  })

  it('offers each incident type to superusers for targeted UI testing', async () => {
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })

    await wrapper.get('.admin-incident-trigger').trigger('click')

    const items = wrapper.findAll('.admin-incident-button')
    expect(items).toHaveLength(7)
    expect(items.map((item) => item.text())).toContain('Fire')

    await items[0].trigger('click')

    expect(incidentStore.spawnDebugIncident).toHaveBeenCalledWith('vault-1', 'test-token', 'fire')
    expect(wrapper.findAll('.admin-incident-button')).toHaveLength(0)
  })

  it('hides the incident dropdown from non-superusers', () => {
    const originalUser = authStore.user
    authStore.user = { is_superuser: false }

    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })

    expect(wrapper.find('.admin-incident-trigger').exists()).toBe(false)
    authStore.user = originalUser
  })

  it('renders the vault action slot at the right end of the bar', () => {
    const wrapper = mount(GameControlPanel, {
      props: { vaultId: 'vault-1' },
      slots: { 'actions-end': '<button data-testid="docked-build">Build</button>' },
    })

    expect(wrapper.find('[data-testid="docked-build"]').exists()).toBe(true)
  })

  it('shows a neutral mode chip for standard vaults without the permanent-death note', () => {
    vaultStore.loadedVaults = { 'vault-1': { vault_mode: 'standard' } }
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })

    expect(wrapper.text()).toContain('STANDARD')
    expect(wrapper.text()).not.toContain('Deaths are permanent')
  })

  it('surfaces the permanent-death rule for survival vaults', () => {
    vaultStore.loadedVaults = { 'vault-1': { vault_mode: 'survival' } }
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })

    expect(wrapper.text()).toContain('SURVIVAL')
    expect(wrapper.text()).toContain('Deaths are permanent')
    expect(wrapper.text()).not.toContain('STANDARD')
  })

  it('hides the mode chip until the vault has loaded', () => {
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })

    expect(wrapper.text()).not.toContain('STANDARD')
    expect(wrapper.text()).not.toContain('SURVIVAL')
  })

  it('renders the inline radio tuner beside the clock when the vault has a radio room', async () => {
    roomStore.rooms = [{ name: 'Radio Studio' }]
    fetchRadioNews.mockResolvedValue(broadcast)

    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })
    await flushPromises()

    // Inline mode: no fixed positioning, so the trigger sits in the control bar.
    expect(wrapper.get('.radio-news-widget__toggle').classes()).not.toContain('fixed')
    expect(fetchRadioNews).toHaveBeenCalledWith('vault-1')
    wrapper.unmount()
  })

  it('leaves the radio out when the vault has no radio room', async () => {
    roomStore.rooms = [{ name: 'Generator' }]

    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })
    await flushPromises()

    expect(wrapper.find('.radio-news-widget').exists()).toBe(false)
    expect(fetchRadioNews).not.toHaveBeenCalled()
  })
})
