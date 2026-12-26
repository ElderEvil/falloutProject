import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import RoomPreviewSection from '@/modules/rooms/components/RoomPreviewSection.vue'
import { vaultMotion } from '@/modules/dwellers/composables/useDwellerTravel'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'

enableAutoUnmount(afterEach)

const dweller = (id: string, name: string) => ({
  id,
  first_name: name,
  last_name: '',
  thumbnail_url: null as string | null,
})

const baseProps = {
  roomName: 'Power Generator',
  imageUrl: null as string | null,
  roomImageUrl: null as string | null,
  dwellerCapacity: 2,
  assignedDwellers: [dweller('d1', 'Ada')],
  showApprenticeSlot: false,
  assignEnabled: true,
}

const mountPreview = (props: Record<string, unknown> = {}) =>
  mount(RoomPreviewSection, { props: { ...baseProps, ...props } })

describe('RoomPreviewSection image aspect', () => {
  it('retains the grid artwork when the full-size scene fails', async () => {
    const wrapper = mountPreview({ imageUrl: '/static/room_images/FOS Diner 1-2.png' })
    await wrapper.get('img.room-image').trigger('error')
    expect(wrapper.get('img.room-image').attributes('src')).toMatch(/^\/assets\/room-grid\//)
  })

  it('waits for the room image aspect before rendering the sprite overlay', async () => {
    const wrapper = mountPreview({ imageUrl: '/static/room_images/wide-room.png' })

    expect(wrapper.find('.dweller-sprites-overlay').exists()).toBe(false)

    const image = wrapper.get('img.room-image')
    expect(image.attributes('style')).toContain('display: none')
    Object.defineProperty(image.element, 'naturalWidth', { value: 1200 })
    Object.defineProperty(image.element, 'naturalHeight', { value: 260 })
    await image.trigger('load')

    expect(image.attributes('style') ?? '').not.toContain('display: none')
    expect(wrapper.find('.dweller-sprites-overlay').exists()).toBe(true)
  })
})

describe('RoomPreviewSection workstations', () => {
  const pose = (station?: 'panel' | 'planter') => ({
    activity: 'bubble',
    slot: 0,
    station,
    style: { '--wander-face': '-1', '--route-share': '0.1' },
  })
  const mountLive = (station?: 'panel' | 'planter') =>
    mount(RoomPreviewSection, {
      props: { ...baseProps, assignedDwellers: [{ ...dweller('d1', 'Ada'), room_id: 'r1' }] },
      global: {
        provide: {
          [vaultMotion as symbol]: {
            enabled: ref(false),
            paused: ref(false),
            speed: ref(1),
            roomPoses: new Map([['r1', () => pose(station)]]),
          },
        },
      },
    })

  it.each([
    ['panel', '.work-panel'],
    ['planter', '.planter'],
  ] as const)('shows the %s the resident works at in the vault grid', (station, selector) => {
    const prop = mountLive(station).get(selector)
    expect(prop.attributes('style')).toContain('--wander-face: -1')
  })

  it('leaves the slot clear when the grid has no station', () => {
    expect(mountLive().find('.scene-station').exists()).toBe(false)
  })
})

describe('RoomPreviewSection pets', () => {
  it('renders the equipped pet inside its dweller slot', () => {
    const wrapper = mountPreview({
      assignedDwellers: [
        {
          ...dweller('d1', 'Ada'),
          pet: { id: 'pet-1', name: 'Dogmeat', image_url: '/static/pets/dogmeat.webp' },
        },
      ],
    })

    expect(wrapper.get('.combat-pet').get('img').attributes('alt')).toContain('Dogmeat')
  })
})

describe('RoomPreviewSection client slot', () => {
  it('keeps the client separate from workers and apprentice assignment', async () => {
    const wrapper = mountPreview({ dwellerCapacity: 1, clientSlot: null, selectionMode: true })
    expect(wrapper.findAll('.dweller-sprite-slot')).toHaveLength(2)
    expect(wrapper.find('.client-slot').exists()).toBe(true)
    expect(wrapper.find('.apprentice-slot').exists()).toBe(false)
    await wrapper.get('button[aria-label="Choose client"]').trigger('click')
    expect(wrapper.emitted('assignClient')).toEqual([[]])
    expect(wrapper.emitted('assignWorker')).toBeUndefined()
    expect(wrapper.emitted('assignApprentice')).toBeUndefined()
  })

  it('uses the same name badge and unassign event for an occupied client', async () => {
    const wrapper = mountPreview({
      dwellerCapacity: 1,
      clientSlot: dweller('client', 'Lucy'),
      selectionMode: true,
      roomName: 'Barbershop',
    })
    expect(wrapper.get('.client-slot .dweller-name-badge').text()).toBe('Lucy')
    expect(wrapper.get('.client-marker').text()).toBe('Client')
    await wrapper.get('button[aria-label="Unassign Lucy from Barbershop"]').trigger('click')
    expect(wrapper.emitted('unassign')).toEqual([['client']])
    expect(wrapper.emitted('activate')).toBeUndefined()
  })
})

describe('RoomPreviewSection people in a choosing room', () => {
  it('opens the person, and swaps them from their own small button', async () => {
    const wrapper = mountPreview({
      dwellerCapacity: 1,
      assignedDwellers: [dweller('barber', 'Ada')],
      clientSlot: dweller('client', 'Lucy'),
      selectionMode: true,
    })
    await wrapper.get('.client-slot .scene-dweller').trigger('click')
    expect(wrapper.emitted('activate')).toEqual([['client']])
    expect(wrapper.emitted('assignClient')).toBeUndefined()
    await wrapper.get('button[aria-label="Choose client: Lucy"]').trigger('click')
    expect(wrapper.emitted('assignClient')).toEqual([[]])
    await wrapper.get('button[aria-label="Choose worker: Ada"]').trigger('click')
    expect(wrapper.emitted('assignWorker')).toEqual([[]])
  })
})

describe('RoomPreviewSection apprentice note', () => {
  it('explains the optional spot, then shows what its apprentice is learning', async () => {
    const wrapper = mountPreview({ showApprenticeSlot: true, ability: 'STRENGTH' })
    expect(wrapper.text()).toContain('Apprentice spot (optional)')
    expect(wrapper.text()).toContain('learns Strength')
    expect(wrapper.text()).toContain('take a worker spot')
    await wrapper.setProps({
      assignedDwellers: [
        {
          ...dweller('kid', 'Billy'),
          strength: 3,
          apprentice_stat: 'strength',
          apprentice_started_at: new Date().toISOString(),
        },
      ],
    })
    expect(wrapper.text()).toContain('Billy is learning Strength')
    expect(wrapper.text()).toContain('half a worker’s output')
    expect(wrapper.text()).toMatch(/3 → 4 · 3h 30m left/)
  })

  it('says nothing in rooms without that spot', () => {
    expect(mountPreview().text()).not.toContain('Apprentice spot')
  })
})

describe('RoomPreviewSection unassign affordance (issue #1083)', () => {
  it.each([
    ['a worker', { assignedDwellers: [dweller('d1', 'Ada')] }, 'Ada', 'd1'],
    [
      'the apprentice',
      {
        showApprenticeSlot: true,
        assignedDwellers: [{ ...dweller('a1', 'Ash'), apprentice_stat: 'strength' }],
      },
      'Ash',
      'a1',
    ],
  ])('emits the ID when %s unassign is activated', async (_label, props, name, id) => {
    const wrapper = mountPreview(props as Record<string, unknown>)

    await wrapper.get(`button[aria-label="Unassign ${name} "]`).trigger('click')

    expect(wrapper.emitted('unassign')).toEqual([[id]])
    expect(wrapper.emitted('activate')).toBeUndefined()
  })

  it('orders workers before the dedicated apprentice slot', () => {
    const wrapper = mountPreview({
      showApprenticeSlot: true,
      dwellerCapacity: 2,
      assignedDwellers: [
        { ...dweller('a1', 'Ash'), apprentice_stat: 'strength' },
        dweller('d1', 'Ada'),
      ],
    })

    const openLabels = wrapper
      .findAll('button[aria-label^="Open"]')
      .map((button) => button.attributes('aria-label'))
    expect(openLabels).toEqual(['Open Ada', 'Open Ash'])
    expect(wrapper.find('.apprentice-ribbon').exists()).toBe(false)
    expect(wrapper.get('.apprentice-marker').text()).toContain('S')
    expect(wrapper.get('.apprentice-marker').attributes('aria-label')).toContain('strength')
    expect(wrapper.get('.apprentice-slot').attributes('class')).toContain('slot-filled')
  })

  it('renders visible silhouette placeholders for empty worker and apprentice slots', () => {
    const wrapper = mountPreview({
      showApprenticeSlot: true,
      dwellerCapacity: 1,
      assignedDwellers: [],
    })

    expect(wrapper.get('.dweller-sprites-overlay').attributes('style')).toContain(
      'FOS_Dw_Default_Human_Male.webp'
    )
    expect(wrapper.get('.scene-empty-worker .empty-dweller-silhouette').element.tagName).toBe(
      'SPAN'
    )
    expect(wrapper.get('.scene-empty-worker .empty-dweller-plus').exists()).toBe(true)

    const apprentice = wrapper.get('.scene-empty-apprentice .empty-dweller-silhouette')
    expect(apprentice.attributes('class')).toContain('empty-dweller-silhouette--apprentice')
    expect(apprentice.attributes('style')).toContain(
      'FOS_Dw_Default_Human_Teen_Male_SkinBrown_HairBrown.webp'
    )
  })

  it('fits assigned portraits inside the slot without the card zoom', () => {
    const wrapper = mountPreview({
      dwellerCapacity: 1,
      assignedDwellers: [
        {
          ...dweller('d1', 'Ada'),
          thumbnail_url: '/static/dweller_images/base/FOS_Dw_Default_Human_Male.webp',
        },
      ],
    })

    const button = wrapper.get('button[aria-label="Open Ada"]')
    expect(button.find('.portrait-clip-all').exists()).toBe(true)
    expect(button.get('img').attributes('class')).not.toContain('default-portrait-zoom')
  })

  it('hides worker assignment actions in a read-only preview', () => {
    const wrapper = mountPreview({ assignEnabled: false })
    expect(wrapper.find('button[aria-label^="Unassign"]').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Assign worker"]').exists()).toBe(false)
    expect(wrapper.find('.empty-dweller-plus').exists()).toBe(false)
    expect(wrapper.get('button[aria-label="Open Ada"]').exists()).toBe(true)
  })

  it('labels workers and the apprentice above their portraits', () => {
    const wrapper = mountPreview({
      showApprenticeSlot: true,
      dwellerCapacity: 1,
      assignedDwellers: [
        { ...dweller('d1', 'Ada'), last_name: 'Lovelace' },
        { ...dweller('a1', 'Ash'), apprentice_stat: 'strength' },
      ],
    })

    expect(wrapper.findAll('.dweller-name-badge').map((node) => node.text())).toEqual([
      'Ada',
      'Ash',
    ])
    expect(wrapper.get('.dweller-name-badge').attributes('title')).toBe('Ada Lovelace')
  })

  it('uses the vault grid standing heights for children, teens and mutants', () => {
    const wrapper = mountPreview({
      dwellerCapacity: 4,
      assignedDwellers: [
        { ...dweller('teen', 'Tess'), age_group: 'teen' },
        { ...dweller('adult', 'Ann'), age_group: 'adult' },
        { ...dweller('child', 'Cal'), age_group: 'child' },
        { ...dweller('mutant', 'Max'), visual_attributes: { race: 'super_mutant' } },
      ],
    })

    const styles = wrapper.findAll('.scene-dweller').map((node) => node.attributes('style'))
    expect(styles[0]).toContain('--dweller-body-scale: 1')
    expect(styles[1]).toContain('--dweller-body-scale: 0.6')
    expect(styles[2]).toContain('--dweller-body-scale: 1.18')
    expect(styles[3]).toContain('--dweller-body-scale: 0.85')
  })
})

describe('RoomPreviewSection room work clips', () => {
  const worker = {
    ...dweller('d1', 'Ada'),
    age_group: 'adult',
    gender: 'female',
    rarity: 'common',
    level: 5,
    health: 80,
    max_health: 100,
    radiation: 0,
    happiness: 90,
    status: 'working',
    room_id: 'room-1',
  }

  it('keeps idle residents off work loops and preserves their mood', () => {
    const wrapper = mountPreview({
      roomName: 'Diner',
      assignedDwellers: [{ ...worker, status: 'idle' }],
    })
    expect(wrapper.getComponent(VaultActor).props()).toMatchObject({ clip: 'idle', happiness: 90 })
  })

  it('passes the room-specific work clip through to the rig actor', () => {
    const wrapper = mountPreview({ roomName: 'Diner', assignedDwellers: [worker] })
    expect(wrapper.getComponent(VaultActor).props('clip')).toBe('workCleaning')
  })

  it('passes distinct APK slot clips for the room footprint and tier', () => {
    const wrapper = mountPreview({
      roomName: 'Diner',
      roomUnits: 6,
      roomTier: 1,
      dwellerCapacity: 2,
      assignedDwellers: [worker, { ...worker, id: 'd2', first_name: 'Grace' }],
    })
    expect(wrapper.findAllComponents(VaultActor).map((actor) => actor.props('clip'))).toEqual([
      'workCleaning',
      'workSitDrinking',
    ])

    const upgraded = mountPreview({
      roomName: 'Diner',
      roomUnits: 9,
      roomTier: 1,
      dwellerCapacity: 1,
      assignedDwellers: [worker],
    })
    expect(upgraded.getComponent(VaultActor).props('clip')).toBe('workButcher')
  })
})

describe('RoomPreviewSection event reactions', () => {
  const worker = {
    ...dweller('d1', 'Ada'),
    age_group: 'adult',
    gender: 'female',
    rarity: 'common',
    level: 5,
    health: 80,
    max_health: 100,
    radiation: 0,
    happiness: 90,
    status: 'working',
    room_id: 'room-1',
  }

  it('plays a level-up beat when an assigned resident levels and then returns to the room clip', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = mountPreview({ roomName: 'Diner', assignedDwellers: [worker] })
      expect(wrapper.getComponent(VaultActor).props('clip')).toBe('workCleaning')

      await wrapper.setProps({ assignedDwellers: [{ ...worker, level: 6 }] })
      await nextTick()
      expect(wrapper.getComponent(VaultActor).props('clip')).toBe('levelUp')

      vi.advanceTimersByTime(1600)
      await nextTick()
      expect(wrapper.getComponent(VaultActor).props('clip')).toBe('workCleaning')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not replay the last rush when the preview reopens', () => {
    const wrapper = mountPreview({
      roomName: 'Diner',
      assignedDwellers: [worker],
      rushed: true,
      rushOutcome: 'success',
    })
    expect(wrapper.getComponent(VaultActor).props('clip')).toBe('workCleaning')
  })

  it.each([
    ['success', 'nukaRush', 3600],
    ['failure', 'awkward', 1400],
  ] as const)(
    'plays the %s rush beat in the open room preview',
    async (outcome, clip, duration) => {
      vi.useFakeTimers()
      try {
        const wrapper = mountPreview({ roomName: 'Diner', assignedDwellers: [worker] })
        expect(wrapper.getComponent(VaultActor).props('clip')).toBe('workCleaning')

        await wrapper.setProps({ rushed: true, rushOutcome: outcome })
        await nextTick()
        expect(wrapper.getComponent(VaultActor).props('clip')).toBe(clip)

        vi.advanceTimersByTime(duration)
        await nextTick()
        expect(wrapper.getComponent(VaultActor).props('clip')).toBe('workCleaning')
      } finally {
        vi.useRealTimers()
      }
    }
  )
})
