import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { nextTick, ref } from 'vue'
import { createIconifyMock, createToastMock } from '../../helpers/mocks'
import { IncidentType } from '@/modules/combat/models/incident'
import { useMediaQuery } from '@vueuse/core'
import { flushPromises, mount } from '@vue/test-utils'
import GameControlPanel from '@/modules/vault/components/shell/GameControlPanel.vue'

const vaultStore = {
  gameState: null as { is_paused: boolean } | null,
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
  fetchIncidents: vi.fn(),
  hasActiveIncidents: false,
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
vi.mock('@iconify/vue/offline', () => createIconifyMock({ template: '<span />', props: [] }))
vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useMediaQuery: vi.fn(() => ref(false)),
}))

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
    vi.mocked(useMediaQuery).mockReturnValue(ref(false))
    vaultStore.loadedVaults = {}
    roomStore.rooms = []
  })

  it('reloads running incidents as part of a resume, since the pause moved their clocks', async () => {
    vaultStore.gameState = { is_paused: true }
    incidentStore.hasActiveIncidents = true
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })

    await wrapper.get('.game-control-actions button').trigger('click')
    await flushPromises()

    expect(vaultStore.resumeVault).toHaveBeenCalledWith('vault-1', expect.any(Function))
    await vaultStore.resumeVault.mock.calls[0]![1]()
    expect(incidentStore.fetchIncidents).toHaveBeenCalledWith('vault-1', 'test-token')
    vaultStore.gameState = null
    incidentStore.hasActiveIncidents = false
  })

  it('closes an open incident menu when the dock collapses it', async () => {
    const shortViewport = ref(false)
    vi.mocked(useMediaQuery).mockReturnValue(shortViewport)
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })

    await wrapper.get('.admin-incident-trigger').trigger('click')
    expect(wrapper.find('[role="menu"]').exists()).toBe(true)

    shortViewport.value = true
    await nextTick()

    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
  })

  it('hands focus to the summary when the dock hides a focused control', async () => {
    const shortViewport = ref(false)
    vi.mocked(useMediaQuery).mockReturnValue(shortViewport)
    const wrapper = mount(GameControlPanel, {
      props: { vaultId: 'vault-1' },
      attachTo: document.body,
    })

    // Pause lives inside the row that `v-show` hides; without a handoff the
    // focused button keeps focus while invisible and the keyboard is stranded.
    const pause = wrapper.get('.game-control-actions button').element as HTMLElement
    pause.focus()
    expect(document.activeElement).toBe(pause)

    shortViewport.value = true
    await nextTick()
    await flushPromises()

    expect((wrapper.get('.game-control-scroller').element as HTMLElement).style.display).toBe(
      'none'
    )
    expect(document.activeElement).toBe(
      wrapper.get('button[aria-label^="Expand game controls"]').element
    )
    wrapper.unmount()
  })

  it('folds the control row behind a summary dock on short viewports', async () => {
    vi.mocked(useMediaQuery).mockReturnValue(ref(true))
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })

    expect((wrapper.get('.game-control-scroller').element as HTMLElement).style.display).toBe(
      'none'
    )

    await wrapper.get('button[aria-label^="Expand game controls"]').trigger('click')
    expect((wrapper.get('.game-control-scroller').element as HTMLElement).style.display).not.toBe(
      'none'
    )

    await wrapper.get('button[aria-label^="Collapse game controls"]').trigger('click')
    expect((wrapper.get('.game-control-scroller').element as HTMLElement).style.display).toBe(
      'none'
    )
  })

  it('keeps pause and spawn controls inside the panel box', () => {
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })
    const panel = wrapper.find('div')

    expect(panel.classes()).toContain('max-w-[calc(100vw-2rem)]')
    expect(panel.classes()).toContain('fixed')
    expect(panel.classes()).toContain('left-1/2')
    expect(panel.classes()).toContain('-translate-x-1/2')
    expect(panel.classes()).not.toContain('right-4')
    expect(wrapper.find('.game-control-actions').exists()).toBe(true)
    expect(wrapper.find('.game-control-actions').classes()).toContain('flex-nowrap')
  })

  it('scrolls the bar without clipping the incident popup', async () => {
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })

    // A scroller on the bar itself computes vertical overflow to auto and would
    // clip the upward popup, so only the inner row scrolls.
    expect(wrapper.find('div').classes()).not.toContain('overflow-x-auto')
    const scroller = wrapper.get('.game-control-scroller')
    expect(scroller.classes()).toContain('overflow-x-auto')
    expect(scroller.classes()).toContain('flex-nowrap')

    await wrapper.get('.admin-incident-trigger').trigger('click')

    expect(scroller.find('[role="menu"]').exists()).toBe(false)
    expect(wrapper.find('[role="menu"]').exists()).toBe(true)
  })

  it('names the trigger for narrow widths where its label is hidden', () => {
    const wrapper = mount(GameControlPanel, { props: { vaultId: 'vault-1' } })
    const trigger = wrapper.get('.admin-incident-trigger')

    expect(trigger.attributes('aria-label')).toBe('Test incidents')
    expect(trigger.attributes('aria-haspopup')).toBe('menu')
    expect(trigger.attributes('aria-expanded')).toBe('false')
  })

  it('moves focus into the list and back to the trigger on Escape', async () => {
    const wrapper = mount(GameControlPanel, {
      props: { vaultId: 'vault-1' },
      attachTo: document.body,
    })

    await wrapper.get('.admin-incident-trigger').trigger('click')
    await flushPromises()

    const items = wrapper.findAll('.admin-incident-button')
    expect(items).toHaveLength(Object.values(IncidentType).length)
    expect(document.activeElement).toBe(items[0]?.element)

    await items[0]?.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[1]?.element)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()

    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.admin-incident-trigger').element)
    wrapper.unmount()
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
    expect(items).toHaveLength(Object.values(IncidentType).length)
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

  it('renders the radio in the control bar and its card outside the scroller', async () => {
    roomStore.rooms = [{ name: 'Radio Studio' }]
    fetchRadioNews.mockResolvedValue(broadcast)

    const wrapper = mount(GameControlPanel, {
      props: { vaultId: 'vault-1' },
      attachTo: document.body,
    })
    await flushPromises()

    expect(wrapper.find('.game-control-actions .radio-news-widget__toggle').exists()).toBe(true)
    expect(wrapper.find('.game-control-scroller #radio-news-panel').exists()).toBe(false)
    expect(document.querySelector('#radio-news-host #radio-news-panel')).not.toBeNull()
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
