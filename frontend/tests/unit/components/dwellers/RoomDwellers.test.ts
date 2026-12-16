import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAxiosMock } from '../../helpers/mocks'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import RoomDwellers from '@/modules/dwellers/components/RoomDwellers.vue'
import { useRelationshipStore } from '@/modules/social/stores/relationship'
import { ambientLine, AMBIENT_LINES } from '@/modules/social/models/ambient'
import type { Relationship } from '@/modules/social/models/relationship'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import { makeDweller } from '../../helpers/dwellerFixtures'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { TooltipProvider } from '@/core/components/ui/tooltip'
import axios from '@/core/plugins/axios'
import { useDwellerTapMove } from '@/modules/dwellers/composables/useDwellerTapMove'
import {
  BUBBLE_HOLD_MS,
  resetSocialBubbles,
  useSocialBubbles,
} from '@/modules/social/composables/useSocialBubbles'

vi.mock('@/core/plugins/axios', () => createAxiosMock())

vi.mock('@iconify/vue/offline', () => ({
  Icon: {
    name: 'Icon',
    props: ['icon'],
    template: '<span :data-icon="icon" />',
  },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  useDwellerTapMove().clear()
})

const touchClick = (element: Element) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
  Object.defineProperty(event, 'pointerType', { value: 'touch' })
  element.dispatchEvent(event)
}

const alice = makeDweller({
  id: 'd1',
  room_id: 'r1',
  first_name: 'Alice',
  last_name: 'Smith',
  level: 3,
  apprentice_stat: null,
})

const bob = {
  ...alice,
  id: 'd2',
  room_id: 'r2',
  first_name: 'Bob',
  last_name: 'Jones',
}

function setFilteredDwellers(dwellers: Array<Record<string, unknown>>) {
  useDwellerFilterStore().dwellers = dwellers as never
}

const ambientRelationship = (overrides: Partial<Relationship> = {}): Relationship => ({
  id: 'rel-1',
  dweller_1_id: 'd1',
  dweller_2_id: 'd2',
  relationship_type: 'friend',
  affinity: 40,
  shares_room: true,
  ambient_kind: 'bonding',
  ...overrides,
})

/** Put a pair in the relationship store the component already reads. */
function setRelationships(rows: Relationship[]) {
  useRelationshipStore().relationships = rows
}

const mountDwellers = () =>
  mount(
    defineComponent({
      components: { RoomDwellers, TooltipProvider },
      template:
        '<TooltipProvider :delay-duration="0"><RoomDwellers room-id="r1" /></TooltipProvider>',
    }),
    { attachTo: document.body }
  )

beforeEach(() => {
  setActivePinia(createPinia())
  setFilteredDwellers([alice])
})

it('selects a dweller on tap for touch assignment', async () => {
  const wrapper = mountDwellers()

  touchClick(wrapper.get('.dweller-avatar').element)
  await nextTick()

  expect(wrapper.find('.dweller-avatar--selected').exists()).toBe(true)
})

it('shows dweller details in an app tooltip on keyboard focus without a browser title', async () => {
  const wrapper = mountDwellers()
  const avatar = wrapper.get('.dweller-avatar')
  expect(avatar.attributes('title')).toBeUndefined()
  await avatar.trigger('focus')
  await vi.waitFor(() =>
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('Alice Smith (Lv3)')
  )
  expect(avatar.attributes('draggable')).toBe('true')
})

it.each([
  ['an equipped pet with an image', '/static/pets/dogmeat.webp'],
  ['an equipped pet without an image', null],
] as const)('marks %s on the avatar and in the tooltip', async (_name, image_url) => {
  setFilteredDwellers([{ ...alice, pet: { id: 'pet-1', name: 'Dogmeat', image_url } }])

  const wrapper = mountDwellers()
  const avatar = wrapper.get('.dweller-avatar')
  expect(avatar.attributes('role')).toBe('group')
  expect(avatar.attributes('aria-label')).toBe('Alice Smith (Lv3), pet Dogmeat')
  expect(avatar.find('.dweller-pet-fallback').exists()).toBe(image_url === null)
  expect(avatar.find('.dweller-pet img').exists()).toBe(image_url !== null)
  if (image_url !== null) {
    expect(avatar.get('.dweller-pet img').attributes('src')).toContain('dogmeat.webp')
  }

  await avatar.trigger('focus')
  await vi.waitFor(() =>
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('Pet Dogmeat')
  )
})

it('orders workers before apprentices and marks the apprentice avatar', () => {
  setFilteredDwellers([
    {
      ...alice,
      id: 'a1',
      first_name: 'Ash',
      last_name: 'Apprentice',
      level: 2,
      apprentice_stat: 'strength',
    },
    alice,
  ])

  const wrapper = mountDwellers()
  const avatars = wrapper.findAll('.dweller-avatar')

  expect(avatars[0].attributes('aria-label')).toContain('Alice Smith (Lv3)')
  expect(avatars[1].attributes('aria-label')).toContain(
    'Ash Apprentice (Lv2), apprentice in Strength'
  )
  expect(avatars[0].attributes('class')).not.toContain('dweller-avatar--apprentice')
  expect(avatars[1].attributes('class')).toContain('dweller-avatar--apprentice')
  expect(avatars[0].find('.apprentice-badge').exists()).toBe(false)
  expect(avatars[1].find('.apprentice-badge').exists()).toBe(true)
})

it('carries the drag-source anchor only on a dweller that can depart', () => {
  setFilteredDwellers([
    { ...alice, id: 'kid', first_name: 'Kid', age_group: 'child' },
    { ...alice, id: 'hurt', first_name: 'Hurt', health: 0 },
    { ...alice, id: 'away', first_name: 'Away', status: 'exploring' },
    { ...alice, id: 'elder', first_name: 'Elder', age_group: 'elder' },
  ])

  const wrapper = mountDwellers()
  const anchorFor = (name: string) =>
    wrapper
      .findAll('.dweller-avatar')
      .find((avatar) => avatar.attributes('aria-label')?.startsWith(name))
      ?.attributes('data-onboarding')

  // The guide asks for a healthy adult, so the spotlight must not land on a child,
  // a wounded dweller or one already away.
  expect(anchorFor('Kid')).toBeUndefined()
  expect(anchorFor('Hurt')).toBeUndefined()
  expect(anchorFor('Away')).toBeUndefined()
  expect(anchorFor('Elder')).toBe('dweller-drag-source')
})

it('keeps the worker visible while a build refresh reloads the filtered page', async () => {
  const filter = useDwellerFilterStore()
  const roomStore = useRoomStore()
  useVaultStore().activeVaultId = 'vault-1'
  useAuthStore().token = 'test-token'
  filter.allDwellers = []
  filter.allDwellersLoadedVaultId = null
  setFilteredDwellers([alice])

  const wrapper = mountDwellers()
  expect(wrapper.findAll('.dweller-avatar')).toHaveLength(1)

  let resolveRoster!: () => void
  const rosterSpy = vi.spyOn(filter, 'fetchAllDwellers').mockReturnValueOnce(
    new Promise<void>((resolve) => {
      resolveRoster = resolve
    })
  )
  const filteredSpy = vi.spyOn(filter, 'fetchWithCurrentFilters').mockImplementation(async () => {
    setFilteredDwellers([bob])
  })
  vi.mocked(axios.post).mockResolvedValueOnce({ data: [] })
  // Preload the dweller barrel: the room store reaches it through a lazy import.
  await import('@/modules/dwellers/stores/dweller')

  const refresh = roomStore.remodelRoom('r1')
  await flushPromises()
  expect(rosterSpy).toHaveBeenCalledWith('vault-1', false, true)
  expect(filteredSpy).not.toHaveBeenCalled()
  expect(wrapper.findAll('.dweller-avatar')).toHaveLength(1)
  expect(wrapper.get('.dweller-avatar').attributes('aria-label')).toContain('Alice Smith')

  filter.allDwellers = [alice, bob] as never
  filter.allDwellersLoadedVaultId = 'vault-1'
  resolveRoster()
  await refresh
  await nextTick()

  expect(filteredSpy).toHaveBeenCalledWith('vault-1')
  expect(wrapper.findAll('.dweller-avatar')).toHaveLength(1)
  expect(wrapper.get('.dweller-avatar').attributes('aria-label')).toContain('Alice Smith')
})

it('names what a co-located pair is doing in the dweller band', () => {
  setFilteredDwellers([alice, { ...alice, id: 'd2', first_name: 'Bob' }])
  setRelationships([ambientRelationship()])

  const wrapper = mountDwellers()
  const chip = wrapper.get('.ambient-chip')

  expect(AMBIENT_LINES.bonding).toContain(chip.attributes('aria-label'))
  // Only a speech mark shows in the band: the line no longer truncates beside the portraits.
  expect(chip.text()).toBe('')
  expect(chip.attributes('data-tone')).toBe('positive')
  // The chip rides the existing band rather than opening a frame of its own.
  expect(chip.element.parentElement).toBe(wrapper.get('.room-dwellers').element)
})

const fourDwellers = () => [
  alice,
  { ...alice, id: 'd2', first_name: 'Bob' },
  { ...alice, id: 'd3', first_name: 'Cara' },
  { ...alice, id: 'd4', first_name: 'Dan' },
]

it('shows only the worst chip when a room holds a feud and a bond', () => {
  setFilteredDwellers(fourDwellers())
  setRelationships([
    ambientRelationship({
      id: 'rel-feud',
      dweller_2_id: 'd2',
      affinity: -70,
      ambient_kind: 'feud',
    }),
    ambientRelationship({ id: 'rel-bond', dweller_1_id: 'd3', dweller_2_id: 'd4', affinity: 60 }),
  ])

  const chips = mountDwellers().findAll('.ambient-chip')

  expect(chips).toHaveLength(1)
  expect(AMBIENT_LINES.feud).toContain(chips[0]!.attributes('aria-label'))
  expect(chips[0]!.attributes('data-tone')).toBe('danger')
})

it('shows the stronger bond when a room holds two of them', () => {
  setFilteredDwellers(fourDwellers())
  const stronger = ambientRelationship({
    id: 'rel-strong',
    dweller_1_id: 'd3',
    dweller_2_id: 'd4',
    affinity: 80,
  })
  setRelationships([ambientRelationship({ id: 'rel-weak', affinity: 30 }), stronger])

  const chips = mountDwellers().findAll('.ambient-chip')

  expect(chips).toHaveLength(1)
  expect(chips[0]!.attributes('aria-label')).toBe(ambientLine(stronger)?.text)
})

it('shows no chip when no pair in the room has a kind', () => {
  setFilteredDwellers(fourDwellers())
  setRelationships([
    ambientRelationship({ id: 'rel-1', dweller_2_id: 'd2', ambient_kind: null }),
    ambientRelationship({
      id: 'rel-2',
      dweller_1_id: 'd3',
      dweller_2_id: 'd4',
      ambient_kind: null,
    }),
  ])

  expect(mountDwellers().find('.ambient-chip').exists()).toBe(false)
})

it.each([
  ['the pair has no kind', ambientRelationship({ ambient_kind: null })],
  ['the pair no longer shares a room', ambientRelationship({ shares_room: false })],
  ['the kind is not in the catalog', ambientRelationship({ ambient_kind: 'picnic' })],
])('leaves the band alone when %s', (_name, relationship) => {
  setFilteredDwellers([alice, { ...alice, id: 'd2', first_name: 'Bob' }])
  setRelationships([relationship])

  const wrapper = mountDwellers()

  expect(wrapper.find('.ambient-chip').exists()).toBe(false)
})

it('keeps a pair out of the band when its partner lives in another room', () => {
  setFilteredDwellers([alice, bob])
  setRelationships([ambientRelationship()])

  const wrapper = mountDwellers()

  expect(wrapper.findAll('.dweller-avatar')).toHaveLength(1)
  expect(wrapper.find('.ambient-chip').exists()).toBe(false)
})

it('ignores a roster loaded for a different vault', () => {
  const filter = useDwellerFilterStore()
  filter.allDwellers = [alice] as never
  filter.allDwellersLoadedVaultId = 'vault-1'
  useVaultStore().activeVaultId = 'vault-2'
  setFilteredDwellers([])

  const wrapper = mountDwellers()

  expect(wrapper.find('.dweller-avatar').exists()).toBe(false)
})

const twoInRoom = () => [
  { ...alice, id: 'd1', room_id: 'r1' },
  { ...alice, id: 'd2', room_id: 'r1' },
]
const bubbleQueue = () => useSocialBubbles().queue
const pushBubble = (id: number, text: string) =>
  bubbleQueue().value.push({ id, dweller1Id: 'd1', dweller2Id: 'd2', text, tone: 'positive' })

describe('ambient bubble claiming', () => {
  beforeEach(() => {
    resetSocialBubbles()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    resetSocialBubbles()
  })

  it('claims a bubble pushed onto an unchanged roster queue', async () => {
    setFilteredDwellers(twoInRoom())
    const wrapper = mountDwellers()
    await nextTick()
    expect(wrapper.find('.social-bubble').exists()).toBe(false)

    pushBubble(1, 'hello')
    await nextTick()

    expect(wrapper.find('.social-bubble').attributes('title')).toBe('hello')
  })

  it('shows the second queued event after the first expires', async () => {
    setFilteredDwellers(twoInRoom())
    const wrapper = mountDwellers()
    await nextTick()
    pushBubble(1, 'first')
    pushBubble(2, 'second')
    await nextTick()
    expect(wrapper.find('.social-bubble').attributes('title')).toBe('first')

    vi.advanceTimersByTime(BUBBLE_HOLD_MS)
    await nextTick()

    expect(wrapper.find('.social-bubble').attributes('title')).toBe('second')
  })

  it('dismissing cancels the hold timer so a later claim is not cleared early', async () => {
    setFilteredDwellers(twoInRoom())
    const wrapper = mountDwellers()
    await nextTick()
    pushBubble(1, 'first')
    await nextTick()
    expect(wrapper.find('.social-bubble').attributes('title')).toBe('first')

    // Dismiss partway through the first bubble's hold.
    vi.advanceTimersByTime(1000)
    await wrapper.get('.social-bubble').trigger('click')
    await nextTick()
    expect(wrapper.find('.social-bubble').exists()).toBe(false)

    // A second claim arms a fresh timer; the dismissed one's old timer must not clear it.
    pushBubble(2, 'second')
    await nextTick()
    expect(wrapper.find('.social-bubble').attributes('title')).toBe('second')

    // Advance past the first bubble's original deadline: only 1000ms of the new hold have elapsed.
    vi.advanceTimersByTime(BUBBLE_HOLD_MS - 1000)
    await nextTick()
    expect(wrapper.find('.social-bubble').attributes('title')).toBe('second')
  })
})
