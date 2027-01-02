import { describe, it, expect, beforeEach, afterEach, vi } from 'vite-plus/test'
import { createRouterMock } from '../../helpers/mocks'
import { enableAutoUnmount, mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { useRoute } from 'vue-router'
import { setActivePinia, createPinia } from 'pinia'
import RoomGrid from '@/modules/rooms/components/RoomGrid.vue'
import { ENTRANCE_UNITS } from '@/modules/rooms/models/grid'
import RoomGridCell from '@/modules/rooms/components/RoomGridCell.vue'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import { makeDweller } from '../../helpers/dwellerFixtures'
import { useTrainingStore } from '@/modules/progression/stores/training'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useToast } from '@/core/composables/useToast'
import { useDwellerTapMove } from '@/modules/dwellers/composables/useDwellerTapMove'
import { petitionApi } from '@/modules/social/api/petition'
import { usePetitionBoardStore } from '@/modules/social/stores/petitionBoard'

vi.mock('vue-router', () => createRouterMock({ params: { id: 'vault-1' } }))

// TooltipLabel is a thin presentational wrapper; stubbing it lets isolated cell
// mounts skip the TooltipProvider ancestor and exposes each label as text.
const tooltipLabelStub = {
  name: 'TooltipLabel',
  props: ['label'],
  template: '<div><slot /><span class="tooltip-label">{{ label }}</span></div>',
}

const roomDetailModalStub = {
  name: 'RoomDetailModal',
  props: ['room'],
  template: '<div data-testid="room-detail-modal" />',
}

const mockRoom = {
  id: 'room-123',
  name: 'Power Generator',
  category: 'power',
  ability: 'strength',
  coordinate_x: 0,
  coordinate_y: 0,
  size: 3,
  size_min: 3,
  tier: 1,
  capacity: 6,
}

const dinerTemplate = {
  name: 'Diner',
  category: 'production',
  ability: 'agility',
  base_cost: 100,
  t2_upgrade_cost: 200,
  t3_upgrade_cost: 400,
  size_min: 3,
  size_max: 9,
  tier: 1,
}

const elevatorTemplate = {
  name: 'Elevator',
  category: 'misc',
  ability: null,
  base_cost: 100,
  t2_upgrade_cost: null,
  t3_upgrade_cost: null,
  size_min: 1,
  size_max: 1,
  tier: 1,
}

const elevatorRoom = {
  ...mockRoom,
  id: 'elev-1',
  name: 'Elevator',
  category: 'misc',
  ability: null,
  coordinate_x: 0,
  coordinate_y: 1,
  size: 1,
  size_min: 1,
}

const trainingRoom = {
  ...mockRoom,
  id: 'training-room-123',
  name: 'Weight Room',
  category: 'training',
}

const productionRoom = {
  ...mockRoom,
  id: 'production-room-123',
  name: 'Power Generator',
  category: 'production',
}

const incident = { id: 'incident-1', room_id: 'room-123', type: 'FIRE', severity: 'medium' }

/** An elevator shaft beside the diner the placement tests start from. */
const elevatorShaft = { ...mockRoom, id: 'shaft', name: 'Elevator', coordinate_x: 6, size: 1 }

const placingDiner = () => placing(dinerTemplate, [elevatorShaft])

const render = (props: Record<string, unknown> = {}): VueWrapper =>
  mount(RoomGrid, {
    props: { incidents: [], ...props },
    global: { stubs: { RoomDetailModal: roomDetailModalStub } },
  })

const renderCell = (room: Record<string, unknown>, props: Record<string, unknown> = {}) =>
  mount(RoomGridCell, {
    props: {
      room,
      showRoomImages: false,
      isPowerOutage: false,
      selected: false,
      isDraggingOver: false,
      highlighted: false,
      ...props,
    },
    global: { stubs: { TooltipLabel: tooltipLabelStub } },
  })

const placing = (
  template: Record<string, unknown>,
  rooms: Record<string, unknown>[] = [mockRoom]
) => {
  const store = useRoomStore()
  store.rooms = rooms as never
  store.selectedRoom = template as never
  store.isPlacingRoom = true
  return store
}

const dropEventFor = (dwellerId: string) => ({
  preventDefault: vi.fn(),
  dataTransfer: {
    getData: vi.fn(() =>
      JSON.stringify({ dwellerId, firstName: 'X', lastName: 'Y', currentRoomId: null })
    ),
  },
})

const dropOn = async (wrapper: VueWrapper, dwellerId: string) => {
  await wrapper.find('.built-room').trigger('drop', dropEventFor(dwellerId) as any)
  await wrapper.vm.$nextTick()
}

/** The grid cell at a 1-based row/column pair of the floor plan, past the drawn entrance. */
const cellAt = (wrapper: VueWrapper, row: number, column: number) =>
  wrapper
    .findAll('.empty')
    .find(
      (cell) =>
        (cell.element as HTMLElement).style.gridRow === String(row) &&
        parseInt((cell.element as HTMLElement).style.gridColumn, 10) === ENTRANCE_UNITS + column
    )!

// Pretend the viewport is a landscape phone (short) or a coarse-pointer device so the
// grid's compact-only scroll behaviour is active.
const mockCompactViewport = () => {
  const originalMatchMedia = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: query.includes('max-height') || query.includes('pointer: coarse'),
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

// Tap selection is shared by the grid, tray and wasteland. Dispose each grid's watchers.
enableAutoUnmount(afterEach)

const ada = { id: 'dweller-1', first_name: 'Ada', last_name: 'Lovelace' }

describe('RoomGrid', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useDwellerTapMove().clear()
    delete useRoute().query.dweller
    const { toasts } = useToast()
    toasts.value = []
  })

  describe('touch selection focus', () => {
    const scrollIntoView = vi.fn()
    // Re-installed on the prototype, so the original is never called detached.
    // oxlint-disable-next-line typescript/unbound-method -- see above.
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView

    beforeEach(() => {
      HTMLElement.prototype.scrollIntoView = scrollIntoView
      scrollIntoView.mockClear()
    })

    afterEach(() => {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView
    })

    it('on a phone scrolls to a tray selection but leaves an in-room pick in place', async () => {
      useRoomStore().rooms = [mockRoom]
      const restore = mockCompactViewport()
      try {
        render()
        const tap = useDwellerTapMove()
        tap.select(ada, mockRoom.id)
        await flushPromises()
        expect(scrollIntoView).not.toHaveBeenCalled()

        tap.clear()
        await flushPromises()
        tap.select(ada)
        await flushPromises()
        expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ block: 'start' })
        )
      } finally {
        restore()
      }
    })

    it('does not scroll on a desktop viewport', async () => {
      useRoomStore().rooms = [mockRoom]
      render()
      useDwellerTapMove().select(ada)
      await flushPromises()
      expect(scrollIntoView).not.toHaveBeenCalled()
    })
  })

  it('keeps the drop hint and main stat highlighted until the drag leaves the room', async () => {
    useRoomStore().rooms = [mockRoom]
    const room = render().get('.built-room')
    const highlighted = () => room.find('.ability-icon--drag-over').exists()
    expect(highlighted()).toBe(false)
    await room.trigger('dragover', { dataTransfer: { dropEffect: '' } })
    expect(room.text()).toContain('Drop to assign')
    expect(highlighted()).toBe(true)
    expect(room.text()).toContain('S · Strength')

    await room.trigger('dragleave', { relatedTarget: room.get('.room-name').element })
    expect(room.text()).toContain('Drop to assign')
    expect(highlighted()).toBe(true)

    await room.trigger('dragleave', { relatedTarget: document.body })
    expect(room.text()).not.toContain('Drop to assign')
    expect(highlighted()).toBe(false)
  })

  it('names the first empty cell and draws ten locked rows below the buildable area', () => {
    const wrapper = render()

    expect(wrapper.find('.room.empty').attributes('aria-label')).toBe(
      'Empty room cell at row 1, column 1'
    )
    expect(wrapper.find('.room.empty').attributes('role')).toBe('img')
    expect(wrapper.findAll('.locked-row')).toHaveLength(10)
  })

  it('moves a tapped worker without opening details, then releases them from the banner', async () => {
    useRoomStore().rooms = [mockRoom]
    const { management } = useDwellerStore()
    const assign = vi.spyOn(management, 'assignDwellerToRoom').mockResolvedValue(undefined as never)
    const unassign = vi
      .spyOn(management, 'unassignDwellerFromRoom')
      .mockResolvedValue(undefined as never)
    const tap = useDwellerTapMove()
    tap.select(ada, 'other-room')
    const wrapper = render()
    expect(wrapper.text()).toContain('Moving Ada Lovelace')

    await wrapper.get('.built-room').trigger('click')
    await flushPromises()
    expect(assign).toHaveBeenCalledWith(ada.id, mockRoom.id)
    expect(wrapper.find('[data-testid="room-detail-modal"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Moving Ada Lovelace')

    tap.select(ada, mockRoom.id)
    await wrapper.vm.$nextTick()
    const button = wrapper.findAll('.touch-move-banner button').find((b) => b.text() === 'Unassign')
    expect(button).toBeTruthy()
    await button!.trigger('click')
    await flushPromises()
    expect(unassign).toHaveBeenCalledWith(ada.id)
    expect(wrapper.find('.touch-move-banner').exists()).toBe(false)
  })

  it.each([
    ['a worker', 'room-123', 1],
    ['someone already waiting', undefined, 0],
  ])('handles %s dropped on the entrance', async (_who, currentRoomId, calls) => {
    useRoomStore().rooms = [mockRoom]
    const unassignSpy = vi
      .spyOn(useDwellerStore().management, 'unassignDwellerFromRoom')
      .mockResolvedValue(undefined as never)
    const wrapper = render()
    const payload = { dwellerId: 'dweller-1', firstName: 'Ada', lastName: 'L', currentRoomId }

    await wrapper.get('[data-vault-entrance]').trigger('drop', {
      dataTransfer: { getData: () => JSON.stringify(payload) },
    })
    await flushPromises()

    expect(unassignSpy).toHaveBeenCalledTimes(calls)
  })

  it('replaces the vault door countdown with Fight when the hold ends', async () => {
    const raid = {
      id: 'r1',
      room_id: 'room-123',
      type: 'raider_attack',
      difficulty: 4,
      rooms_affected: ['room-123'],
    }
    const cell = renderCell(mockRoom, { incident: raid, holdSeconds: 12 })
    expect(cell.get('.incident-badge-label').text()).toBe('HOLDS 12s')
    await cell.setProps({ holdSeconds: 0 })
    expect(cell.get('.incident-badge-label').text()).toBe('FIGHT')
  })

  it('opens details from the visibly labelled room and updates them on upgrade', async () => {
    const store = useRoomStore()
    store.rooms = [mockRoom]
    const wrapper = render()
    const room = wrapper.get('.built-room')
    expect(room.attributes('aria-label')).toBeUndefined()
    expect(room.text()).toContain('T1')
    expect(wrapper.find('[data-testid="room-detail-modal"]').exists()).toBe(false)
    await room.trigger('click')
    expect(wrapper.find('[data-testid="room-detail-modal"]').exists()).toBe(true)

    const upgraded = { ...mockRoom, tier: 2, size: 6, image_url: '/static/upgraded.png' }
    store.rooms = [upgraded]
    await wrapper.vm.$nextTick()
    expect(wrapper.getComponent({ name: 'RoomDetailModal' }).props('room')).toEqual(upgraded)
  })

  it('announces the power room with its onboarding anchor when opened', async () => {
    useRoomStore().rooms = [productionRoom]
    const listener = vi.fn()
    window.addEventListener('onboarding:room-opened', listener)
    try {
      const wrapper = render()
      await wrapper.get('.built-room').trigger('click')
      expect(listener).toHaveBeenCalledOnce()
      expect((listener.mock.calls[0][0] as CustomEvent).detail).toEqual({ anchor: 'room-power' })
    } finally {
      window.removeEventListener('onboarding:room-opened', listener)
    }
  })

  describe('Room Highlighting', () => {
    it('marks the waiting decision on the Overseer’s Office only', async () => {
      const office = {
        ...mockRoom,
        id: 'office-123',
        name: "Overseer's Office",
      }
      useRoomStore().rooms = [office, mockRoom]
      useVaultStore().activeVaultId = 'vault-1'
      const boardStore = usePetitionBoardStore()
      vi.spyOn(petitionApi, 'getBoard').mockResolvedValue({
        overseer: null,
        cases: [],
        orders: { options: [] },
      } as never)
      await boardStore.fetchBoard('vault-1')
      const wrapper = render()

      await vi.waitFor(() => expect(wrapper.findAll('.office-mark')).toHaveLength(1))
      expect(wrapper.find('.office-hint').text()).toBe('Choose an Overseer')

      boardStore.reset()
      await flushPromises()
      expect(wrapper.find('.office-mark').exists()).toBe(false)
    })

    it('tracks the highlighted room through selection changes and a live fire', async () => {
      const store = useRoomStore()
      store.rooms = [mockRoom]
      const wrapper = render({ highlightedRoomId: null })
      const highlighted = () => wrapper.get('.built-room').classes().includes('highlighted')
      expect(highlighted()).toBe(false)
      await wrapper.setProps({ highlightedRoomId: 'different-room-id' })
      expect(highlighted()).toBe(false)
      await wrapper.setProps({ highlightedRoomId: mockRoom.id })
      expect(highlighted()).toBe(true)
      await wrapper.setProps({ incidents: [incident] })
      expect(wrapper.get('.built-room').classes()).toEqual(
        expect.arrayContaining(['highlighted', 'has-incident'])
      )

      store.rooms = [mockRoom, { ...mockRoom, id: 'room-456', name: 'Diner' }]
      await wrapper.setProps({ incidents: [] })
      const rooms = wrapper.findAll('.built-room')
      expect(rooms).toHaveLength(2)
      expect(rooms[0].classes()).toContain('highlighted')
      expect(rooms[1].classes()).not.toContain('highlighted')
    })

    it.each(['enter', 'space'] as const)(
      'does not emit the room click when %s activates the incident badge',
      async (key) => {
        const wrapper = renderCell(mockRoom, { showRoomImages: true, incident })

        const badge = wrapper.find('.incident-badge')
        expect(badge.exists()).toBe(true)
        await badge.trigger(`keydown.${key}`)

        expect(wrapper.emitted('incident-click')).toBeTruthy()
        expect(wrapper.emitted('click')).toBeFalsy()
      }
    )
  })

  describe('Elevator Gating', () => {
    it('locks lower levels until an elevator opens a floor', async () => {
      const store = useRoomStore()
      store.rooms = [mockRoom]
      const wrapper = render()
      const unlockedRows = () =>
        wrapper
          .findAll('.empty:not(.level-locked)')
          .map((cell) => (cell.element as HTMLElement).style.gridRow)
      expect(wrapper.findAll('.empty').length).toBeGreaterThan(8)
      expect(new Set(unlockedRows())).toEqual(new Set(['1']))

      store.rooms = [
        mockRoom,
        { ...mockRoom, id: 'elev-1', name: 'Elevator', coordinate_x: 0, coordinate_y: 3 },
      ]
      await wrapper.vm.$nextTick()
      expect(unlockedRows()).toContain('4')
    })

    it('previews a diner beside a one-unit elevator only after the level unlocks', async () => {
      const store = placing(dinerTemplate)
      const wrapper = render()
      const locked = wrapper.get('.empty.level-locked')
      await locked.trigger('mouseenter')
      expect(locked.classes()).toContain('level-locked')
      expect(locked.classes()).not.toContain('hover-preview')

      store.rooms = [mockRoom, { ...elevatorRoom, coordinate_x: 6 }]
      await wrapper.vm.$nextTick()
      const cell = cellAt(wrapper, 2, 8)
      await cell.trigger('mouseenter')
      expect(cell.classes()).toContain('hover-preview')
      expect(cell.classes()).toContain('valid-placement')
    })

    it('marks an elevator preview as invalid when there is no elevator above', async () => {
      placing(elevatorTemplate)

      const cell = render().findAll('.empty:not(.level-locked)')[1]
      await cell.trigger('mouseenter')

      expect(cell.classes()).toContain('hover-preview')
      expect(cell.classes()).toContain('invalid-placement')
    })

    it('allows an elevator preview on a locked level when stacked under one', async () => {
      placing(elevatorTemplate, [
        mockRoom,
        { ...mockRoom, id: 'elev-1', name: 'Elevator', coordinate_x: 6, coordinate_y: 3 },
      ])

      // Level 4 has no elevator (locked) but is directly below the level-3
      // elevator, so an elevator preview there must be valid. While placing
      // an elevator the locked styling is lifted so the cell is interactive.
      const cell = cellAt(render(), 5, 7)
      expect(cell.classes()).not.toContain('level-locked')
      await cell.trigger('mouseenter')

      expect(cell.classes()).toContain('hover-preview')
      expect(cell.classes()).toContain('valid-placement')
    })

    it('rejects a regular room preview on the elevator shaft column', async () => {
      placing(dinerTemplate, [])
      const shaftCell = cellAt(render(), 2, 7)
      await shaftCell.trigger('mouseenter')
      expect(shaftCell.classes()).not.toContain('valid-placement')
    })
  })

  describe('Room placement', () => {
    it('rejects a gap in both the preview and click handler', async () => {
      const roomStore = placingDiner()
      const build = vi.spyOn(roomStore, 'buildRoom')
      const wrapper = render()
      const cell = wrapper.get('[aria-label="Build room at row 1, column 11"]')
      await cell.trigger('mouseenter')
      expect(cell.classes()).toContain('invalid-placement')
      await cell.trigger('click')
      expect(build).not.toHaveBeenCalled()

      const adjacent = wrapper.get('[aria-label="Build room at row 1, column 8"]')
      await adjacent.trigger('mouseenter')
      expect(adjacent.classes()).toContain('valid-placement')
    })

    it.each([
      ['built', 'Diner built successfully!'],
      ['extended', 'Diner extended!'],
    ])('shows the %s toast for a new room', async (result, message) => {
      useAuthStore().token = 'mock-token'
      const roomStore = placingDiner()
      vi.spyOn(roomStore, 'buildRoom').mockResolvedValue(result as never)

      const wrapper = render()
      await wrapper.get('[aria-label="Build room at row 1, column 8"]').trigger('click')
      await wrapper.vm.$nextTick()

      expect(useToast().toasts.value.find((toast) => toast.variant === 'success')?.message).toBe(
        message
      )
    })

    it('keeps the selected room active for repeated Shift-click builds', async () => {
      const roomStore = placingDiner()

      // The first build places a Diner at x=7, which makes the neighbouring
      // slot at x=10 a valid adjacent placement for the repeat build.
      const builtDiner = {
        ...mockRoom,
        id: 'diner-1',
        name: 'Diner',
        category: 'production',
        ability: 'agility',
        coordinate_x: 7,
      }
      const build = vi.spyOn(roomStore, 'buildRoom').mockImplementation(async () => {
        roomStore.rooms = [...roomStore.rooms, builtDiner]
        return 'built'
      })

      const wrapper = render()

      await wrapper.get('[aria-label="Build room at row 1, column 8"]').trigger('click', {
        shiftKey: true,
      })
      await flushPromises()

      await wrapper.get('[aria-label="Build room at row 1, column 11"]').trigger('click', {
        shiftKey: true,
      })
      await flushPromises()

      expect(build).toHaveBeenCalledTimes(2)
      expect(roomStore.selectedRoom).toStrictEqual(dinerTemplate)
      expect(roomStore.isPlacingRoom).toBe(true)
    })

    it('ignores a second click in flight and exits placement when the build settles', async () => {
      const roomStore = placingDiner()
      const pending = Promise.withResolvers<'built'>()
      const build = vi.spyOn(roomStore, 'buildRoom').mockReturnValue(pending.promise)

      const wrapper = render()
      const cell = wrapper.get('[aria-label="Build room at row 1, column 8"]')

      // The first placement is still awaiting; a second click on the same cell
      // must not start a parallel build request.
      await cell.trigger('click')
      await cell.trigger('click')

      expect(build).toHaveBeenCalledTimes(1)

      pending.resolve('built')
      await flushPromises()
      expect(roomStore.selectedRoom).toBeNull()
      expect(roomStore.isPlacingRoom).toBe(false)
    })
  })

  describe('Training Assignment on Drop', () => {
    const arrangeDrop = (room: Record<string, unknown>) => {
      useAuthStore().token = 'mock-token'
      useRoomStore().rooms = [room]
      const assign = vi
        .spyOn(useDwellerStore().management, 'assignDwellerToRoom')
        .mockResolvedValue({ id: 'dweller-123', room_id: room.id, status: 'training' } as any)
      const training = useTrainingStore()
      const startTraining = vi.spyOn(training, 'startTraining')
      const refresh = vi.spyOn(training, 'fetchVaultTrainings').mockResolvedValue()
      return { assign, startTraining, refresh }
    }

    it('lets the move start the session and refreshes the training counts', async () => {
      const { assign, startTraining, refresh } = arrangeDrop(trainingRoom)

      await dropOn(render(), 'dweller-123')

      expect(assign).toHaveBeenCalledWith('dweller-123', 'training-room-123')
      // The server starts the session with the move; a second start would be refused as "already training".
      expect(startTraining).not.toHaveBeenCalled()
      expect(refresh).toHaveBeenCalled()
    })

    it('explains that nobody works in the Barbershop instead of sending the move', async () => {
      const { assign } = arrangeDrop({ ...productionRoom, name: 'Barbershop' })

      await dropOn(render(), 'dweller-123')

      expect(assign).not.toHaveBeenCalled()
      expect(
        useToast()
          .toasts.value.map((toast) => toast.message)
          .join()
      ).toContain('Nobody works in the Barbershop')
    })

    it('leaves training alone when the dweller lands in a non-training room', async () => {
      const { assign, startTraining, refresh } = arrangeDrop(productionRoom)

      await dropOn(render(), 'dweller-123')

      expect(assign).toHaveBeenCalled()
      expect(startTraining).not.toHaveBeenCalled()
      expect(refresh).not.toHaveBeenCalled()
    })
  })

  describe('Cell rendering', () => {
    it('renders an elevator icon and no info overlay for 1-unit cells', () => {
      const wrapper = renderCell(elevatorRoom)

      expect(wrapper.find('.room-info-overlay').exists()).toBe(false)
      expect(wrapper.find('.small-cell-icon').exists()).toBe(true)
      expect(wrapper.find('.small-cell-icon-svg').exists()).toBe(true)
    })

    it('shows a regular room name and updates its accessible tier and pulse on upgrade', async () => {
      const wrapper = renderCell(mockRoom)
      expect(wrapper.find('.room-info-overlay').exists()).toBe(true)
      expect(wrapper.find('.small-cell-icon').exists()).toBe(false)
      expect(wrapper.get('.room-name').text()).toBe('Power Generator')

      await wrapper.setProps({ merged: true })
      expect(wrapper.find('.room-merge-pulse').exists()).toBe(true)
      await wrapper.setProps({ room: { ...mockRoom, tier: 2 }, merged: false })
      const root = wrapper.get('.built-room')
      expect(root.attributes('aria-label')).toBeUndefined()
      expect(root.text()).toContain('Power Generator')
      expect(root.text()).toContain('T2')
      expect(root.attributes('title')).toBeUndefined()
      expect(wrapper.get('.tooltip-label').text()).toBe('Power Generator (Tier 2)')
    })

    it('gives Fight the tier slot, keeping the name and selected action tooltips', async () => {
      const wrapper = renderCell({ ...mockRoom, tier: 1, t2_upgrade_cost: 200 }, { incident })
      expect(wrapper.find('.incident-badge').exists()).toBe(true)
      expect(wrapper.find('.room-tier').exists()).toBe(false)
      expect(wrapper.get('.room-name').text()).toBe('Power Generator')

      await wrapper.setProps({ selected: true })
      const labels = wrapper.findAll('.tooltip-label').map((label) => label.text())
      expect(labels).toContain('Power Generator (Tier 1)')
      expect(labels).toContain('Upgrade to Tier 2 (200 caps)')
      expect(labels).toContain('Destroy Room')
      expect(labels).toContain('Fight FIRE')
    })
  })

  describe('Apprentice drop gating', () => {
    const dwellerIn = (overrides: Record<string, unknown>) =>
      ({
        first_name: 'X',
        last_name: 'Y',
        room_id: 'production-room-123',
        age_group: 'adult',
        apprentice_stat: null,
        ...overrides,
      }) as any

    const staffedFull = [dwellerIn({ id: 'adult-1' }), dwellerIn({ id: 'adult-2' })]

    const setupDrop = (dwellers: any[], roster: any[] = []) => {
      useAuthStore().token = 'mock-token'
      useRoomStore().rooms = [productionRoom]
      const dwellerStore = useDwellerStore()
      dwellerStore.filter.dwellers = dwellers
      if (roster.length) {
        useVaultStore().activeVaultId = 'vault-1'
        dwellerStore.filter.allDwellers = roster
        dwellerStore.filter.allDwellersLoadedVaultId = 'vault-1'
      }
      return dwellerStore
    }

    const assignSpyFor = (id: string) =>
      vi.spyOn(useDwellerStore().management, 'assignDwellerToRoom').mockResolvedValue({ id } as any)

    it('lets a youth apprentice be dropped on a fully staffed production room', async () => {
      setupDrop([...staffedFull, dwellerIn({ id: 'teen-1', room_id: null, age_group: 'teen' })])
      const assign = assignSpyFor('teen-1')

      await dropOn(render(), 'teen-1')

      expect(assign).toHaveBeenCalledWith('teen-1', 'production-room-123')
    })

    it('admits an apprentice the filter hides when the vault roster has it', async () => {
      const teen = dwellerIn({ id: 'teen-1', room_id: null, age_group: 'teen' })
      setupDrop([...staffedFull], [...staffedFull, teen])
      const assign = assignSpyFor('teen-1')

      await dropOn(render(), 'teen-1')

      expect(assign).toHaveBeenCalledWith('teen-1', 'production-room-123')
    })

    it('still blocks an adult when all worker slots are taken', async () => {
      setupDrop([...staffedFull, dwellerIn({ id: 'adult-3', room_id: null })])
      const assign = assignSpyFor('adult-3')

      await dropOn(render(), 'adult-3')

      expect(assign).not.toHaveBeenCalled()
    })

    it('does not count an apprentice against worker capacity for adults', async () => {
      setupDrop([
        dwellerIn({ id: 'adult-1' }),
        dwellerIn({ id: 'teen-1', age_group: 'teen', apprentice_stat: 'strength' }),
        dwellerIn({ id: 'adult-3', room_id: null }),
      ])
      const assign = assignSpyFor('adult-3')

      await dropOn(render(), 'adult-3')

      expect(assign).toHaveBeenCalledWith('adult-3', 'production-room-123')
    })

    it('refuses a drop for someone who is away, with the reason on screen', async () => {
      setupDrop([dwellerIn({ id: 'raider-1', room_id: null, status: 'raiding' })])
      const assign = assignSpyFor('raider-1')

      await dropOn(render(), 'raider-1')

      expect(assign).not.toHaveBeenCalled()
      const warning = useToast().toasts.value.find((toast) => toast.variant === 'warning')
      expect(warning?.message).toContain('cannot be moved')
    })
  })

  describe('Living vault motion', () => {
    it('pauses room actors while the vault is paused', async () => {
      useRoomStore().rooms = [mockRoom]
      useDwellerFilterStore().dwellers = [makeDweller({ room_id: 'room-123' })]
      const vault = useVaultStore()
      vault.gameState = { is_paused: true }
      const wrapper = render()
      await wrapper.vm.$nextTick()

      const avatar = () => wrapper.get('.dweller-avatar').attributes('style') ?? ''
      expect(avatar()).toContain('--play: paused')

      vault.gameState = { is_paused: false }
      await wrapper.vm.$nextTick()
      expect(avatar()).toContain('--play: running')
    })

    it('rests while the player is away, unless an incident is running', async () => {
      vi.useFakeTimers()
      try {
        useRoomStore().rooms = [mockRoom]
        useDwellerFilterStore().dwellers = [makeDweller({ room_id: 'room-123' })]
        const wrapper = render()
        const avatar = () => wrapper.get('.dweller-avatar').attributes('style') ?? ''

        window.dispatchEvent(new Event('blur'))
        await vi.advanceTimersByTimeAsync(30_000)
        expect(avatar()).toContain('--play: paused')

        await wrapper.setProps({ incidents: [{ id: 'i1', room_id: 'elsewhere' } as never] })
        expect(avatar()).toContain('--play: running')

        await wrapper.setProps({ incidents: [] })
        expect(avatar()).toContain('--play: paused')
        window.dispatchEvent(new Event('focus'))
        await wrapper.vm.$nextTick()
        expect(avatar()).toContain('--play: running')
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('Room overlay requests', () => {
    it('opens a room requested before the grid mounted', async () => {
      useRoomStore().rooms = [mockRoom]

      const wrapper = render({ openRoomId: 'room-123' })
      await wrapper.vm.$nextTick()

      expect(wrapper.emitted('roomOpened')).toHaveLength(1)
      expect(wrapper.find('[data-testid="room-detail-modal"]').exists()).toBe(true)
    })

    it('keeps a restored dweller above rooms that finish loading later', async () => {
      const roomStore = useRoomStore()
      useRoute().query.dweller = 'dweller-1'
      roomStore.rooms = []
      const wrapper = render({ openRoomId: 'room-123' })
      roomStore.rooms = [mockRoom]
      await wrapper.vm.$nextTick()
      expect(wrapper.emitted('roomOpened')).toBeUndefined()

      delete useRoute().query.dweller
      roomStore.rooms = [{ ...mockRoom }]
      await wrapper.vm.$nextTick()
      expect(wrapper.emitted('roomOpened')).toHaveLength(1)
    })

    it('restores a requested room after its data finishes loading', async () => {
      const roomStore = useRoomStore()
      roomStore.rooms = []
      const wrapper = render({ openRoomId: 'room-123' })
      await wrapper.vm.$nextTick()
      expect(wrapper.emitted('roomOpened')).toBeUndefined()

      roomStore.rooms = [mockRoom]
      await wrapper.vm.$nextTick()
      expect(wrapper.emitted('roomOpened')).toHaveLength(1)
    })
  })
})
