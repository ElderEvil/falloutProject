import { afterEach, describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { createIconifyMock, createToastMock } from '../../helpers/mocks'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import UnassignedDwellers from '@/modules/dwellers/components/UnassignedDwellers.vue'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { makeDweller } from '../../helpers/dwellerFixtures'
import { useDwellerTapMove } from '@/modules/dwellers/composables/useDwellerTapMove'

// Mock Iconify
vi.mock('@iconify/vue/offline', () => createIconifyMock())

// Mock components
vi.mock('@/modules/dwellers/components/stats/DwellerStatusBadge.vue', () => ({
  default: { template: '<div class="status-badge-mock"></div>', props: ['status', 'size'] },
}))

vi.mock('@/modules/dwellers/components/DwellerFilterPanel.vue', () => ({
  default: {
    template: '<div class="filter-panel-mock"><slot name="additional-filters" /></div>',
    props: ['showStatusFilter', 'showAgeFilter'],
  },
}))

// Mock auth service to prevent network calls
vi.mock('@/modules/auth/services/authService', () => ({
  authService: {
    getCurrentUser: vi
      .fn()
      .mockResolvedValue({ data: { id: 'user-1', email: 'test@example.com' } }),
    login: vi.fn(),
    register: vi.fn(),
    refreshToken: vi.fn(),
    logout: vi.fn(),
  },
}))

// Mock toast composable
const mockToast = createToastMock()

vi.mock('@/core/composables/useToast', () => ({
  useToast: () => mockToast,
}))

afterEach(() => {
  useDwellerTapMove().clear()
})

const touchClick = (element: Element) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
  Object.defineProperty(event, 'pointerType', { value: 'touch' })
  element.dispatchEvent(event)
}

// Pretend the viewport matches a media query. The component reads the same queries
// through useMediaQuery; the returned callback restores the previous matcher so one
// test cannot leak viewport state into the next.
const mockMediaQuery = (matches: (query: string) => boolean) => {
  const originalMatchMedia = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: matches(query),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  return () => {
    window.matchMedia = originalMatchMedia
  }
}

// Landscape phone: short viewport and a coarse primary pointer.
const mockCompactViewport = () =>
  mockMediaQuery((query) => query.includes('max-height') || query.includes('pointer: coarse'))

// Short desktop window: dense layout, but a mouse still has to drag.
const mockShortFinePointerViewport = () => mockMediaQuery((query) => query.includes('max-height'))

const mockDweller = makeDweller({
  id: 'dweller-1',
  first_name: 'John',
  last_name: 'Doe',
  room_id: null,
})

// Consistent drag payload for the room -> unassigned drop path.
const dropEvent = (currentRoomId: string | null) => ({
  dataTransfer: {
    getData: () =>
      JSON.stringify({ dwellerId: 'dweller-1', firstName: 'John', lastName: 'Doe', currentRoomId }),
  },
})

describe('UnassignedDwellers', () => {
  let dwellerStore: any
  let dwellerManagementStore: any

  beforeEach(() => {
    setActivePinia(createPinia())
    const stores = useDwellerStore()
    dwellerStore = stores.filter
    dwellerManagementStore = stores.management
    useAuthStore().token = 'mock-token'
    dwellerStore.dwellers = []
    dwellerStore.allDwellers = []
    dwellerStore.resetFilters()
    dwellerManagementStore.unassignDwellerFromRoom = vi.fn().mockResolvedValue(undefined)
    vi.clearAllMocks()
  })

  // Both projections are populated in the app; the roster is what the tray reads.
  const setRoster = (dwellers: any[]) => {
    dwellerStore.dwellers = dwellers
    dwellerStore.allDwellers = dwellers
  }

  const mountPanel = (dwellers: any[] = []) => {
    setRoster(dwellers)
    return mount(UnassignedDwellers)
  }

  const isOpen = (wrapper: ReturnType<typeof mount>) =>
    (wrapper.get('details').element as HTMLDetailsElement).open

  const clickChip = async (wrapper: ReturnType<typeof mount>, label: string) => {
    const chip = wrapper.findAll('.filter-chip').find((c) => c.text() === label)
    expect(chip).toBeTruthy()
    await chip!.trigger('click')
  }

  it('selects a dweller on tap for touch assignment', async () => {
    const wrapper = mountPanel([mockDweller])

    touchClick(wrapper.get('.dweller-card').element)
    await nextTick()

    expect(wrapper.find('.dweller-card--selected').exists()).toBe(true)
    // Desktop keeps the tray open so several dwellers can be picked in a row.
    expect(isOpen(wrapper)).toBe(true)
  })

  it('leaves a mouse click to the page even where the hardware reports touch', async () => {
    // A touchscreen laptop reports coarse-pointer hardware; the click still has
    // to be judged by its own source, or the mouse would start picking dwellers
    // up and the next room click would move them instead of opening the room.
    const originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query.includes('pointer: coarse'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia

    try {
      const wrapper = mountPanel([mockDweller])
      const card = wrapper.get('.dweller-card').element
      const container = wrapper.get('.dweller-grid-container').element
      const bubbled = vi.fn()
      container.addEventListener('click', bubbled)

      const mouseClick = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
      Object.defineProperty(mouseClick, 'pointerType', { value: 'mouse' })
      card.dispatchEvent(mouseClick)
      await nextTick()

      expect(wrapper.find('.dweller-card--selected').exists()).toBe(false)
      expect(bubbled).toHaveBeenCalledTimes(1)

      // The same hardware still selects when the activation itself was a touch.
      touchClick(card)
      await nextTick()
      expect(wrapper.find('.dweller-card--selected').exists()).toBe(true)

      container.removeEventListener('click', bubbled)
    } finally {
      window.matchMedia = originalMatchMedia
    }
  })

  it('selects a dweller from the keyboard', async () => {
    const wrapper = mountPanel([mockDweller])

    await wrapper.get('.dweller-card').trigger('keydown', { key: 'Enter' })

    expect(wrapper.find('.dweller-card--selected').exists()).toBe(true)
  })

  describe('rendering', () => {
    it('renders the panel header and description', () => {
      const wrapper = mountPanel()

      expect(wrapper.text()).toContain('Unassigned Dwellers')
      expect(wrapper.text()).toContain('Drag dwellers here to unassign them from rooms')
    })

    it('shows the empty state when no unassigned dwellers', () => {
      const wrapper = mountPanel()

      expect(wrapper.text()).toContain('All dwellers are assigned!')
      expect(wrapper.find('.count-badge').text()).toBe('0')
    })

    it('renders a card with name, level and every SPECIAL stat', () => {
      const wrapper = mountPanel([mockDweller])

      expect(wrapper.find('.count-badge').text()).toBe('1')
      expect(wrapper.text()).toContain('John Doe')
      expect(wrapper.text()).toContain('Lv 5')
      expect(wrapper.findAll('.stat-label').map((label) => label.text())).toEqual([
        'S',
        'P',
        'E',
        'C',
        'I',
        'A',
        'L',
      ])
    })

    it('renders one card per unassigned dweller and counts them', () => {
      const wrapper = mountPanel([
        mockDweller,
        { ...mockDweller, id: 'dweller-2', first_name: 'Jane', last_name: 'Smith' },
        { ...mockDweller, id: 'dweller-3' },
      ])

      expect(wrapper.findAll('.dweller-card')).toHaveLength(3)
      expect(wrapper.text()).toContain('John Doe')
      expect(wrapper.text()).toContain('Jane Smith')
      expect(wrapper.find('.count-badge').text()).toBe('3')
    })

    it('shows the filtered count against the total when a filter narrows the tray', async () => {
      const legendary = makeDweller({
        id: 'legendary-1',
        first_name: 'Ada',
        rarity: 'legendary',
      })
      const common = makeDweller({ id: 'common-1', first_name: 'Ben', rarity: 'common' })
      const wrapper = mountPanel([legendary, common])

      expect(wrapper.get('.count-badge').text()).toBe('2')

      await clickChip(wrapper, 'Legendary')

      expect(wrapper.findAll('.dweller-card')).toHaveLength(1)
      expect(wrapper.get('.count-badge').text()).toBe('1 / 2')
    })
  })

  describe('compact layout', () => {
    it('switches to the touch hint and hides the drag handle on short or coarse viewports', () => {
      const restore = mockCompactViewport()
      try {
        const wrapper = mountPanel([mockDweller])

        expect(wrapper.text()).toContain('Tap a dweller, then a room to assign')
        expect(wrapper.text()).not.toContain('Drag dwellers here to unassign them from rooms')
        expect(wrapper.find('.drag-indicator').exists()).toBe(false)
      } finally {
        restore()
      }
    })

    it('shows a check on the selected card and hides the drag handle', async () => {
      const restore = mockCompactViewport()
      try {
        const wrapper = mountPanel([mockDweller])

        expect(wrapper.find('.selected-check').exists()).toBe(false)

        touchClick(wrapper.get('.dweller-card').element)
        await nextTick()

        expect(wrapper.find('.selected-check').exists()).toBe(true)
      } finally {
        restore()
      }
    })

    it('folds the tray after a tap so the room grid comes back on screen', async () => {
      const restore = mockCompactViewport()
      try {
        const wrapper = mountPanel([mockDweller])
        expect(isOpen(wrapper)).toBe(true)

        touchClick(wrapper.get('.dweller-card').element)
        await nextTick()

        expect(isOpen(wrapper)).toBe(false)
        expect(useDwellerTapMove().selected.value?.id).toBe(mockDweller.id)
      } finally {
        restore()
      }
    })

    it('keeps the drag handle and desktop hint on fine-pointer viewports', () => {
      const wrapper = mountPanel([mockDweller])

      expect(wrapper.text()).toContain('Drag dwellers here to unassign them from rooms')
      expect(wrapper.find('.drag-indicator').exists()).toBe(true)
    })

    it('keeps drag affordances in a short fine-pointer window', () => {
      const restore = mockShortFinePointerViewport()
      try {
        const wrapper = mountPanel([mockDweller])

        // The tray is dense, but a mouse cannot tap-select, so the drag copy and
        // handle have to stay.
        expect(wrapper.text()).toContain('Drag dwellers here to unassign them from rooms')
        expect(wrapper.find('.drag-indicator').exists()).toBe(true)
      } finally {
        restore()
      }
    })

    it('keeps the tray open for keyboard selection in a short fine-pointer window', async () => {
      const restore = mockShortFinePointerViewport()
      try {
        const wrapper = mountPanel([mockDweller])

        await wrapper.get('.dweller-card').trigger('keydown', { key: 'Enter' })

        expect(isOpen(wrapper)).toBe(true)
        expect(wrapper.find('.selected-check').exists()).toBe(true)
      } finally {
        restore()
      }
    })
  })

  describe('roster source', () => {
    it('renders exactly the assignable roster, in the shared name order', () => {
      const wrapper = mountPanel([
        makeDweller({ id: 'd1', first_name: 'Ada', last_name: 'Vance', status: 'idle' }),
        makeDweller({ id: 'd2', first_name: 'Ben', last_name: 'Ware', status: 'working' }),
        makeDweller({ id: 'd3', first_name: 'Cy', last_name: 'Jones', status: 'questing' }),
        makeDweller({ id: 'd4', first_name: 'Dee', last_name: 'Moss', room_id: 'room-1' }),
        makeDweller({
          id: 'd5',
          first_name: 'Eli',
          last_name: 'Booker',
          age_group: 'child',
          status: 'idle',
        }),
      ])

      expect(wrapper.findAll('.dweller-name').map((name) => name.text())).toEqual([
        'Ada Vance',
        'Ben Ware',
        'Eli Booker',
      ])
      expect(wrapper.get('.count-badge').text()).toBe('3')
    })

    it('keeps non-human dwellers when the filtered page omits them', () => {
      const human = { ...mockDweller, id: 'human-1', first_name: 'Sarah' }
      const ghoul = {
        ...mockDweller,
        id: 'ghoul-1',
        first_name: 'Cooper',
        visual_attributes: { race: 'ghoul' },
      }

      // Setting a race filter makes the server-backed page (`dwellers`) human-only,
      // while the unfiltered roster (`allDwellers`) still holds every dweller. The
      // assignment tray promises to ignore roster filters, so the ghoul must remain.
      dwellerStore.setFilterRace('human')
      dwellerStore.dwellers = [human]
      dwellerStore.allDwellers = [human, ghoul]
      // The tray reads the whole vault only once it is known to be the whole vault.
      dwellerStore.allDwellersLoadedVaultId = 'vault-1'

      const wrapper = mount(UnassignedDwellers)

      expect(wrapper.findAll('.dweller-card')).toHaveLength(2)
      expect(wrapper.text()).toContain('Cooper')
      expect(wrapper.text()).toContain('Sarah')
      expect(wrapper.get('.count-badge').text()).toBe('2')
    })
  })

  describe('full vault hint', () => {
    const quarters = { id: 'quarters', name: 'Living Quarters', size: 3, size_min: 3 }
    const worker = (id: string) => makeDweller({ id, first_name: id, room_id: 'quarters' })

    // Slot counts are only trusted from the whole vault's roster.
    const mountVault = (dwellers: any[], { complete = true } = {}) => {
      useRoomStore().rooms = [quarters] as any
      useVaultStore().activeVaultId = 'vault-1'
      dwellerStore.allDwellersLoadedVaultId = complete ? 'vault-1' : null
      return mountPanel(dwellers)
    }

    it('tells the player to build when no room has a free slot', () => {
      const wrapper = mountVault([mockDweller, worker('w1'), worker('w2')])

      expect(wrapper.text()).toContain('Every room is full')
    })

    it('stays quiet while a room still has a free slot', () => {
      const wrapper = mountVault([mockDweller, worker('w1')])

      expect(wrapper.text()).not.toContain('Every room is full')
    })

    it('stays quiet when only a filtered page of the roster is loaded', () => {
      const wrapper = mountVault([mockDweller, worker('w1'), worker('w2')], { complete: false })

      expect(wrapper.text()).not.toContain('Every room is full')
    })
  })

  describe('collapsed panel', () => {
    it('keeps the panel collapsed and the count current when dwellers refresh', async () => {
      const wrapper = mountPanel([mockDweller])
      const summary = wrapper.get('summary')

      await summary.trigger('click')
      expect(isOpen(wrapper)).toBe(false)
      expect(wrapper.get('.dweller-card').isVisible()).toBe(false)
      expect(wrapper.get('.filter-panel-mock').isVisible()).toBe(false)

      setRoster([mockDweller, { ...mockDweller, id: 'dweller-2' }])
      await flushPromises()
      expect(isOpen(wrapper)).toBe(false)
      expect(summary.get('.count-badge').text()).toBe('2')

      await summary.trigger('click')
      expect(wrapper.get('.dweller-card').isVisible()).toBe(true)
      expect(wrapper.get('.filter-panel-mock').isVisible()).toBe(true)
    })

    it('unassigns room dwellers dropped on the collapsed header', async () => {
      const wrapper = mountPanel()
      expect(isOpen(wrapper)).toBe(false)

      await wrapper.get('summary').trigger('drop', dropEvent('room-1'))
      await flushPromises()

      expect(dwellerManagementStore.unassignDwellerFromRoom).toHaveBeenCalledExactlyOnceWith(
        'dweller-1'
      )
      expect(mockToast.success).toHaveBeenCalledWith('John Doe unassigned from room')
      expect(isOpen(wrapper)).toBe(false)
    })

    it('starts collapsed when empty and unfolds when a dweller needs assigning', async () => {
      const wrapper = mountPanel()
      expect(isOpen(wrapper)).toBe(false)

      setRoster([mockDweller])
      await flushPromises()
      expect(isOpen(wrapper)).toBe(true)

      setRoster([])
      await flushPromises()
      expect(isOpen(wrapper)).toBe(false)
    })

    it('asks to be put away once the last dweller is placed', async () => {
      const wrapper = mountPanel([mockDweller])
      expect(wrapper.emitted('close')).toBeUndefined()
      setRoster([])
      await flushPromises()
      expect(wrapper.emitted('close')).toHaveLength(1)
    })

    it('unfolds on drag-over so the drop zone can catch the dweller', async () => {
      const wrapper = mountPanel()
      expect(isOpen(wrapper)).toBe(false)

      await wrapper.get('details').trigger('dragover', { dataTransfer: { dropEffect: '' } })
      expect(isOpen(wrapper)).toBe(true)
    })

    it('stays open on a zero-match filter so its own controls keep working', async () => {
      const wrapper = mountPanel([mockDweller])
      expect(isOpen(wrapper)).toBe(true)

      await clickChip(wrapper, 'Legendary')

      expect(isOpen(wrapper)).toBe(true)
      expect(wrapper.text()).toContain('No dwellers match the filters')
    })
  })

  describe('filtering', () => {
    it.each([
      ['an assigned dweller', { room_id: 'room-1' }],
      ['an exploring dweller', { status: 'exploring' }],
      ['a questing dweller', { status: 'questing' }],
    ])('filters out %s', (_name, patch) => {
      const wrapper = mountPanel([{ ...mockDweller, ...patch }])

      expect(wrapper.find('.dweller-card').exists()).toBe(false)
      expect(wrapper.text()).toContain('All dwellers are assigned!')
    })

    const adultDweller = {
      ...mockDweller,
      id: 'dweller-adult',
      first_name: 'Ada',
      age_group: 'adult',
      rarity: 'legendary',
    }
    const childDweller = {
      ...mockDweller,
      id: 'dweller-child',
      first_name: 'Tim',
      age_group: 'child',
      rarity: 'common',
    }

    it('renders rarity filter chips', () => {
      const wrapper = mountPanel([mockDweller])

      expect(wrapper.findAll('.filter-chip').map((c) => c.text())).toContain('Legendary')
      expect(wrapper.find('.filter-group .filter-group-label').exists()).toBe(true)
      expect(wrapper.find('.filter-group .filter-options').exists()).toBe(true)
    })

    it('filters cards by the shared age preference', () => {
      dwellerStore.setFilterAgeGroup('adult')
      const wrapper = mountPanel([adultDweller, childDweller])

      const cards = wrapper.findAll('.dweller-card')
      expect(cards.length).toBe(1)
      expect(cards[0].text()).toContain('Ada')
    })

    it('filters cards by rarity', async () => {
      const wrapper = mountPanel([adultDweller, childDweller])

      await clickChip(wrapper, 'Legendary')

      const cards = wrapper.findAll('.dweller-card')
      expect(cards.length).toBe(1)
      expect(cards[0].text()).toContain('Ada')
    })

    it('shows a filtered-out message instead of the all-assigned state', () => {
      dwellerStore.setFilterAgeGroup('child')
      const wrapper = mountPanel([adultDweller])

      expect(wrapper.text()).toContain('No dwellers match the filters')
      expect(wrapper.text()).not.toContain('All dwellers are assigned!')
    })

    it('tints the avatar ring by rarity', () => {
      const wrapper = mountPanel([adultDweller])

      expect(wrapper.find('.dweller-avatar').attributes('style')).toContain('--rarity-ring')
    })
  })

  describe('drag and drop', () => {
    it('makes dweller cards draggable and emits dragStart/dragEnd', async () => {
      const wrapper = mountPanel([mockDweller])
      const card = wrapper.find('.dweller-card')
      expect(card.attributes('draggable')).toBe('true')

      await card.trigger('dragstart', {
        dataTransfer: { effectAllowed: '', setData: vi.fn() },
      })
      expect(wrapper.emitted('dragStart')![0][0]).toMatchObject({ id: mockDweller.id })

      await card.trigger('dragend')
      expect(wrapper.emitted('dragEnd')).toHaveLength(1)
    })

    it('shows drop overlay when dragging over', async () => {
      const wrapper = mountPanel([mockDweller])

      await wrapper.find('.dweller-grid-container').trigger('dragover', {
        dataTransfer: { dropEffect: '' },
      })
      await flushPromises()

      expect(wrapper.find('.drop-overlay').exists()).toBe(true)
      expect(wrapper.text()).toContain('Drop to unassign')
    })

    it.each([false, true])(
      'keeps the drop hint active across panel children (populated=%s)',
      async (populated) => {
        const wrapper = mountPanel(populated ? [mockDweller] : [])
        const area = wrapper.get(populated ? '.dweller-grid-container' : '.empty-state')
        await area.trigger('dragover', { dataTransfer: { dropEffect: '' } })
        expect(wrapper.text()).toContain('Drop to unassign')

        await area.trigger('dragleave', { relatedTarget: wrapper.get('summary').element })
        expect(wrapper.text()).toContain('Drop to unassign')

        await wrapper.get('details').trigger('dragleave', { relatedTarget: document.body })
        expect(wrapper.text()).not.toContain('Drop to unassign')
      }
    )

    it('unassigns the dropped dweller and confirms it', async () => {
      const wrapper = mountPanel()

      await wrapper.find('.empty-state').trigger('drop', dropEvent('room-1'))
      await flushPromises()

      expect(dwellerManagementStore.unassignDwellerFromRoom).toHaveBeenCalledExactlyOnceWith(
        'dweller-1'
      )
      expect(mockToast.success).toHaveBeenCalledWith('John Doe unassigned from room')
    })

    it('does not unassign a dweller that has no room', async () => {
      const wrapper = mountPanel()

      await wrapper.find('.empty-state').trigger('drop', dropEvent(null))
      await flushPromises()

      expect(dwellerManagementStore.unassignDwellerFromRoom).not.toHaveBeenCalled()
    })

    it('reports an unassign failure instead of a success', async () => {
      dwellerManagementStore.unassignDwellerFromRoom = vi
        .fn()
        .mockRejectedValue(new Error('Unassign failed'))
      const wrapper = mountPanel()

      await wrapper.find('.empty-state').trigger('drop', dropEvent('room-1'))
      await flushPromises()

      expect(dwellerManagementStore.unassignDwellerFromRoom).toHaveBeenCalledWith('dweller-1')
      expect(mockToast.error).toHaveBeenCalledWith('Failed to unassign dweller')
    })
  })
})
