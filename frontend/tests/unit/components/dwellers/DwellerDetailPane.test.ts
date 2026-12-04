import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { createToastMock } from '../../helpers/mocks'
import { ref } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useFeatureFlagsStore } from '@/core/stores/featureFlags'
import { ApiError } from '@/core/utils/api'
import DwellerDetailPane from '@/modules/dwellers/components/DwellerDetailPane.vue'
import {
  createMockDwellerDetailContext,
  mountWithDwellerContext,
} from '../../helpers/dwellerDetailContext'
import type { Dweller } from '@/modules/dwellers/models/dweller'

const { getBoard, appoint } = vi.hoisted(() => ({ getBoard: vi.fn(), appoint: vi.fn() }))
const mockToast = createToastMock()

vi.mock('@/modules/social/api/petition', () => ({ petitionApi: { getBoard, rule: vi.fn() } }))
vi.mock('@/modules/social/api/overseer', () => ({
  overseerApi: { appoint, recall: vi.fn() },
}))
vi.mock('@/core/composables/useToast', () => ({ useToast: () => mockToast }))

let pinia: ReturnType<typeof createPinia>

beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  vi.clearAllMocks()
  getBoard.mockResolvedValue({ capacity: 1, overseer: null, cases: [] })
  appoint.mockReset()
  const flags = useFeatureFlagsStore()
  flags.raceMechanics = true
  flags.factionMechanics = true
})

// The header owns the identity lockup now, so gender/rarity/age and the
// race/faction/state chips are asserted here rather than on the card.
const dweller = {
  id: '11111111-2222-3333-4444-555555555555',
  first_name: 'Nora',
  last_name: 'Vance',
  gender: 'female',
  rarity: 'rare',
  age_group: 'adult',
  is_dead: false,
  is_permanently_dead: false,
  status: 'working',
  level: 12,
  health: 82,
  max_health: 100,
  radiation: 12,
  happiness: 64,
  experience: 0,
  stimpack: 0,
  radaway: 0,
  room: { id: 'room-1', name: 'Power Generator', category: 'production' },
  visual_attributes: { race: 'ghoul', faction: 'raiders', state_of_being: 'sane' },
} as unknown as Dweller

function mountPane(currentDweller: Dweller = dweller, embedded = false) {
  const ctx = createMockDwellerDetailContext({
    dweller: ref(currentDweller) as never,
    vaultId: ref('vault-1'),
  } as never)
  return mountWithDwellerContext(DwellerDetailPane, {
    context: ctx,
    props: { embedded },
    global: { plugins: [pinia], stubs: { RouterLink: true } },
  } as never)
}

describe('DwellerDetailPane header lockup', () => {
  it('omits page navigation inside the modal while keeping the same detail content', () => {
    const wrapper = mountPane(dweller, true)

    expect(wrapper.find('[aria-label="Breadcrumb"]').exists()).toBe(false)
    expect(wrapper.find('.dweller-name').text()).toContain('Nora Vance')
  })

  it('names the dweller, says what they are doing, and keeps the room out of the name row', () => {
    const wrapper = mountPane()

    expect(wrapper.find('.dweller-name').text()).toContain('Nora Vance')
    expect(wrapper.findAll('.activity-caption')).toHaveLength(1)
    expect(wrapper.find('.activity-caption').text()).toBe('Power Generator')
    expect(wrapper.find('.name-line').text()).not.toContain('Power Generator')
  })

  it('shows gender, rarity and age badges', () => {
    const wrapper = mountPane()

    const badges = wrapper.findAll('.dweller-badge')
    expect(badges.find((b) => b.attributes('aria-label') === 'Gender: Female')).toBeDefined()
    expect(badges.find((b) => b.attributes('aria-label') === 'Rarity: Rare')).toBeDefined()
    expect(badges.find((b) => b.attributes('aria-label') === 'Age group: Adult')).toBeDefined()
  })

  it('combines race and state in one badge beside faction', () => {
    const wrapper = mountPane()

    const identity = wrapper.find('[aria-label="Dweller identity"]')
    expect(identity.exists()).toBe(true)
    expect(identity.findAll('.dweller-badge')).toHaveLength(2)
    expect(identity.find('[aria-label="Ghoul · Sane"]').exists()).toBe(true)
    expect(identity.text()).toContain('Raiders')
  })

  it.each([
    ['ghoul', undefined],
    ['super_mutant', undefined],
    ['synth', 'gen_1'],
    ['synth', 'gen_2'],
  ])('identifies %s/%s as ageless and radiation immune', (race, state_of_being) => {
    const wrapper = mountPane({
      ...dweller,
      visual_attributes: { race, state_of_being },
    } as Dweller)

    expect(wrapper.find('[aria-label="Race traits: Ageless · Radiation Immune"]').exists()).toBe(
      true
    )
  })

  it.each([
    ['an organic Gen-3 synth', { race: 'synth', state_of_being: 'gen_3' }],
    ['a human', { race: 'human' }],
  ])('does not mark %s as radiation immune', (_name, visual_attributes) => {
    const wrapper = mountPane({ ...dweller, visual_attributes } as Dweller)

    expect(wrapper.find('[aria-label="Race traits: Ageless · Radiation Immune"]').exists()).toBe(
      false
    )
    expect(wrapper.text()).not.toContain('Ageless · Radiation Immune')
  })
})

describe('DwellerDetailPane overseer seat', () => {
  it('offers the chair to a living adult', async () => {
    const wrapper = mountPane()
    await flushPromises()

    expect(wrapper.find('.overseer-appoint').exists()).toBe(true)
  })

  it('hides the chair from a child', async () => {
    const wrapper = mountPane({ ...dweller, age_group: 'child' } as Dweller)
    await flushPromises()

    expect(wrapper.find('.overseer-appoint').exists()).toBe(false)
  })

  it('offers Recall instead of appointing the seated holder', async () => {
    getBoard.mockResolvedValue({
      capacity: 2,
      overseer: { dweller_id: dweller.id, name: 'Nora Vance', authority: 9 },
      cases: [],
    })
    const wrapper = mountPane()
    await flushPromises()

    expect(wrapper.find('.overseer-appoint').exists()).toBe(false)
    expect(wrapper.find('.overseer-recall').exists()).toBe(true)
  })

  it('toasts a refused appointment instead of crashing', async () => {
    appoint.mockRejectedValue(
      new ApiError({ status: 400, detail: 'Only an adult can oversee the vault' })
    )
    const wrapper = mountPane()
    await flushPromises()

    await wrapper.find('.overseer-appoint').trigger('click')
    await flushPromises()

    expect(mockToast.error).toHaveBeenCalledWith('Only an adult can oversee the vault')
    expect(wrapper.find('.overseer-appoint').attributes('disabled')).toBeUndefined()
  })

  it('reveals the chair after retrying a failed board read', async () => {
    getBoard.mockRejectedValueOnce(new Error('board unavailable'))
    const wrapper = mountPane()
    await flushPromises()

    expect(wrapper.find('.overseer-appoint').exists()).toBe(false)
    expect(wrapper.find('.overseer-retry').exists()).toBe(true)

    await wrapper.find('.overseer-retry').trigger('click')
    await flushPromises()

    expect(wrapper.find('.overseer-appoint').exists()).toBe(true)
    expect(wrapper.find('.overseer-retry').exists()).toBe(false)
  })
})
