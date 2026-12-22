import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { defineComponent, inject, reactive, ref, type Ref } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import App from '@/App.vue'
import DwellerChatModal from '@/modules/chat/components/DwellerChatModal.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'

// App hosts the global chat modal via the ?chat= query param; without a router
// installed the composables would throw, so stub them for the mount smoke tests.
const routeQuery = reactive<Record<string, string | undefined>>({})
const { mockRouterReplace } = vi.hoisted(() => ({ mockRouterReplace: vi.fn() }))
vi.mock('vue-router', () => ({
  useRoute: () => ({
    query: routeQuery,
    params: { id: 'vault-1' },
    path: '/vault/vault-1',
    meta: {},
  }),
  useRouter: () => ({ replace: mockRouterReplace }),
}))

const profileStoreMock = vi.hoisted(() => ({
  ensureProfileLoaded: vi.fn(),
  clearProfile: vi.fn(),
}))

const desktopUpdateState = vi.hoisted(() => ({
  changelog: null as Ref<boolean> | null,
  update: null as Ref<boolean> | null,
}))

vi.mock('@/modules/profile/stores/profile', () => ({
  useProfileStore: () => ({
    profile: null,
    ensureProfileLoaded: profileStoreMock.ensureProfileLoaded,
    clearProfile: profileStoreMock.clearProfile,
    savePreferences: vi.fn(),
  }),
}))

vi.mock('@/modules/profile/composables/useSoundProfileSync', () => ({
  useSoundProfileSync: () => ({ flush: vi.fn() }),
}))

vi.mock('@/core/composables/useVisualEffects', () => ({
  useVisualEffects: () => ({
    // Raw preference on, but reduced motion gates the effective value off:
    // App must forward the gated value, never the raw preference.
    flickering: ref(true),
    isFlickeringEnabled: ref(false),
    scanlines: ref(false),
    glowClass: ref(''),
    flickerOpacity: ref(1),
    toggleFlickering: vi.fn(),
  }),
}))
vi.mock('@/core/composables/useTheme', () => ({
  useTheme: () => ({
    currentTheme: ref('green'),
    setTheme: vi.fn(),
    availableThemes: [],
  }),
}))
vi.mock('@/core/composables/useTokenRefresh', () => ({ useTokenRefresh: vi.fn() }))
vi.mock('@/modules/vault/composables/useResourceWarnings', () => ({ useResourceWarnings: vi.fn() }))
vi.mock('@/core/composables/useVersionDetection', async () => {
  const { ref } = await import('vue')
  desktopUpdateState.changelog = ref(false)
  return {
    useVersionDetection: () => ({
      showChangelogModal: desktopUpdateState.changelog,
      versionInfo: { current: '2.30.0', lastSeen: null },
      markVersionAsSeen: vi.fn(),
      hideChangelog: vi.fn(),
    }),
  }
})

vi.mock('@/core/composables/useDesktopUpdate', async () => {
  const { ref } = await import('vue')
  desktopUpdateState.update = ref(false)
  return {
    useDesktopUpdate: () => ({ visible: desktopUpdateState.update }),
    isWindowsDesktop: () => false,
    resetDesktopUpdate: () => {},
  }
})

vi.mock('@/core/utils/desktop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/core/utils/desktop')>()
  return { ...actual, isDesktopShell: () => true }
})
vi.mock('@/core/composables/useGaryMode', () => ({
  useGaryMode: () => ({ isGaryMode: ref(false) }),
}))
vi.mock('@/core/composables/useFakeCrash', () => ({
  useFakeCrash: () => ({ isCrashing: ref(false), resetCrash: vi.fn() }),
}))

const baseStubs = {
  DefaultLayout: { template: '<main><slot /></main>' },
  UToastContainer: true,
  ChangelogModal: true,
  DesktopUpdateModal: true,
  GaryOverlay: true,
  FakeCrashOverlay: true,
  'router-view': true,
}

/** Mounts App with the layout/overlay stubs every case except the probe tests relies on. */
function mountApp(stubs: Record<string, unknown> = {}, pinia: Pinia = createPinia()): VueWrapper {
  return mount(App, { global: { plugins: [pinia], stubs: { ...baseStubs, ...stubs } } })
}

describe('App', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    for (const key of Object.keys(routeQuery)) delete routeQuery[key]
    desktopUpdateState.changelog!.value = false
    if (desktopUpdateState.update) desktopUpdateState.update.value = false
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('mounts without unresolved-component warnings after Nuxt UI removal', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const wrapper = mountApp()

    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('Failed to resolve component'))
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('UApp'))
    wrapper.unmount()
  })

  it('suppresses the changelog while the desktop update prompt is visible', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore().token = 'token'
    desktopUpdateState.changelog!.value = true

    const wrapper = mountApp(
      {
        ChangelogModal: {
          name: 'ChangelogModal',
          template: '<div data-testid="changelog" />',
        },
        DesktopUpdateModal: {
          name: 'DesktopUpdateModal',
          template: '<div data-testid="update" />',
        },
      },
      pinia
    )

    await flushPromises()
    expect(wrapper.find('[data-testid="changelog"]').exists()).toBe(true)

    desktopUpdateState.update!.value = true
    await flushPromises()
    expect(wrapper.find('[data-testid="changelog"]').exists()).toBe(false)

    desktopUpdateState.update!.value = false
    await flushPromises()
    expect(wrapper.find('[data-testid="changelog"]').exists()).toBe(true)

    wrapper.unmount()
  })

  it('loads the profile when authenticated', () => {
    localStorage.setItem('token', 'test-token')
    localStorage.setItem('user', JSON.stringify({ id: 'user-a' }))

    const wrapper = mountApp()

    expect(profileStoreMock.ensureProfileLoaded).toHaveBeenCalled()
    expect(profileStoreMock.clearProfile).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('reloads the profile when the authenticated account changes without logout', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const auth = useAuthStore()
    auth.token = 'token-a'
    auth.user = { id: 'user-a' } as NonNullable<typeof auth.user>

    const wrapper = mountApp({}, pinia)

    profileStoreMock.ensureProfileLoaded.mockClear()
    auth.user = { id: 'user-b' } as NonNullable<typeof auth.user>
    await wrapper.vm.$nextTick()
    expect(profileStoreMock.ensureProfileLoaded).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('clears the profile when not authenticated', () => {
    const wrapper = mountApp()

    expect(profileStoreMock.clearProfile).toHaveBeenCalled()
    expect(profileStoreMock.ensureProfileLoaded).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('hosts dweller details for the current vault and keeps the room when closing', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore().token = 'mock-token'
    routeQuery.dweller = 'dweller-1'
    routeQuery.roomId = 'room-1'

    const wrapper = mountApp(
      {
        DwellerDetailModal: {
          name: 'DwellerDetailModal',
          props: ['dwellerId', 'vaultId'],
          emits: ['close'],
          template: `<button data-testid="close-dweller" @click="$emit('close')">Close</button>`,
        },
      },
      pinia
    )

    await flushPromises()
    const modal = wrapper.findComponent({ name: 'DwellerDetailModal' })
    expect(modal.props('dwellerId')).toBe('dweller-1')
    expect(modal.props('vaultId')).toBe('vault-1')
    await wrapper.get('[data-testid="close-dweller"]').trigger('click')
    expect(mockRouterReplace).toHaveBeenCalledWith({
      query: { roomId: 'room-1', dweller: undefined },
    })
    useAuthStore().token = null
    await flushPromises()
    expect(wrapper.findComponent({ name: 'DwellerDetailModal' }).exists()).toBe(false)
    wrapper.unmount()
  })

  it('remounts chat when the query switches directly to another dweller', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore().token = 'mock-token'
    const fetchDweller = vi
      .spyOn(useDwellerStore().filter, 'fetchDwellerDetails')
      .mockResolvedValue(null)
    routeQuery.chat = 'dweller-1'

    const wrapper = mountApp({}, pinia)

    await flushPromises()
    const firstChat = wrapper.findComponent(DwellerChatModal)
    expect(firstChat.exists()).toBe(true)
    expect(fetchDweller).toHaveBeenCalledWith('dweller-1')

    routeQuery.chat = 'dweller-2'
    await flushPromises()

    const secondChat = wrapper.findComponent(DwellerChatModal)
    expect(secondChat.props('dwellerId')).toBe('dweller-2')
    expect(fetchDweller).toHaveBeenCalledWith('dweller-2')
    wrapper.unmount()
  })

  it('forwards the motion-gated flicker state, not the raw preference', () => {
    const DefaultLayoutProbe = defineComponent({
      name: 'DefaultLayout',
      props: { isFlickering: Boolean, flickerOpacity: Number },
      template: '<main data-testid="default-layout"><slot /></main>',
    })
    const FlickerProbe = defineComponent({
      setup() {
        const isFlickering = inject('isFlickering', ref(false))
        return { isFlickering }
      },
      template: '<span data-testid="flicker-probe">{{ isFlickering }}</span>',
    })

    const wrapper = mountApp({ DefaultLayout: DefaultLayoutProbe, 'router-view': FlickerProbe })

    expect(wrapper.findComponent({ name: 'DefaultLayout' }).props('isFlickering')).toBe(false)
    expect(wrapper.get('[data-testid="flicker-probe"]').text()).toBe('false')
    wrapper.unmount()
  })
})
