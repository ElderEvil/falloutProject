import { beforeEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import axios from '@/core/plugins/axios'
import GearPlanBar from '@/modules/storage/components/GearPlanBar.vue'

vi.mock('@/core/plugins/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }))

const weaponRow = (overrides: Record<string, unknown> = {}) => ({
  item_id: 'weapon-1',
  item_name: 'Gauss rifle',
  dweller_id: 'dweller-1',
  dweller_name: 'Alice Hudson',
  dweller_level: 50,
  gain_label: '+16.5 damage',
  gain_value: 16.5,
  ...overrides,
})

const outfitRow = (overrides: Record<string, unknown> = {}) => ({
  item_id: 'outfit-1',
  item_name: 'Power armor',
  dweller_id: 'dweller-2',
  dweller_name: 'Bridget Parrish',
  dweller_level: 12,
  room_name: 'Power Generator',
  room_tier: 3,
  gain_label: '+2 STR',
  gain_value: 2,
  ...overrides,
})

const capacity = (overrides: Record<string, number> = {}) => ({
  weapons_spare: 726,
  weapons_unarmed: 2820,
  outfits_spare: 915,
  outfits_without: 2466,
  ...overrides,
})

const plan = (overrides: Record<string, unknown> = {}) => ({
  capacity: capacity(),
  weapons: [weaponRow()],
  outfits: [outfitRow()],
  ...overrides,
})

const respondWith = (payload: Record<string, unknown>) =>
  vi.mocked(axios.get).mockResolvedValue({ data: payload })

async function mountBar() {
  const wrapper = mount(GearPlanBar, { props: { vaultId: 'vault-1' } })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

it('renders the two plan lines with locale-formatted counts', async () => {
  respondWith(plan())
  const wrapper = await mountBar()

  expect(wrapper.text()).toContain('726 spare weapons · 2,820 unarmed')
  expect(wrapper.text()).toContain('915 spare outfits · 2,466 without')
  expect(wrapper.text()).not.toContain('2820')
  expect(wrapper.text()).not.toContain('2466')
  expect(wrapper.findAll('button')).toHaveLength(2)
  for (const button of wrapper.findAll('button')) {
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(button.attributes('aria-controls')).toBeUndefined()
  }
  wrapper.unmount()
})

it('uses singular nouns when a vault holds one spare item', async () => {
  respondWith(
    plan({
      capacity: capacity({
        weapons_spare: 1,
        weapons_unarmed: 1,
        outfits_spare: 1,
        outfits_without: 1,
      }),
    })
  )
  const wrapper = await mountBar()

  expect(wrapper.text()).toContain('1 spare weapon · 1 unarmed')
  expect(wrapper.text()).toContain('1 spare outfit · 1 without')
  wrapper.unmount()
})

it.each(['weapons', 'outfits'] as const)(
  'renders no %s line when its spare count is zero',
  async (kind) => {
    respondWith(
      plan({
        capacity: capacity({ [`${kind}_spare`]: 0 }),
      })
    )
    const wrapper = await mountBar()

    expect(wrapper.findAll('button')).toHaveLength(1)
    const spare = kind === 'weapons' ? 'spare weapons' : 'spare outfits'
    expect(wrapper.text()).not.toContain(spare)
    expect(wrapper.text()).toContain(
      kind === 'weapons' ? '915 spare outfits · 2,466 without' : '726 spare weapons · 2,820 unarmed'
    )
    wrapper.unmount()
  }
)

it('expands weapons without expanding outfits and vice versa', async () => {
  respondWith(plan())
  const wrapper = await mountBar()
  const [weaponsButton, outfitsButton] = wrapper.findAll('button')

  await weaponsButton.trigger('click')
  expect(weaponsButton.attributes('aria-expanded')).toBe('true')
  expect(weaponsButton.attributes('aria-controls')).toBeDefined()
  expect(outfitsButton.attributes('aria-expanded')).toBe('false')
  expect(wrapper.findAll('ul')).toHaveLength(1)
  expect(wrapper.find('ul').text()).toContain('Gauss rifle')

  await weaponsButton.trigger('click')
  expect(wrapper.findAll('ul')).toHaveLength(0)

  await outfitsButton.trigger('click')
  expect(weaponsButton.attributes('aria-expanded')).toBe('false')
  expect(outfitsButton.attributes('aria-expanded')).toBe('true')
  expect(wrapper.findAll('ul')).toHaveLength(1)
  expect(wrapper.find('ul').text()).toContain('Power armor')
  wrapper.unmount()
})

it('renders each weapon row with its dweller label, item and untouched gain label', async () => {
  respondWith(plan({ weapons: [weaponRow({ room_name: null })] }))
  const wrapper = await mountBar()
  await wrapper.findAll('button')[0].trigger('click')

  const rows = wrapper.findAll('li')
  expect(rows).toHaveLength(1)
  expect(rows[0].text()).toBe('Alice Hudson (lv 50) ← Gauss rifle +16.5 damage')
  wrapper.unmount()
})

it('renders the outfit room clause, and falls back without a room', async () => {
  respondWith(
    plan({
      capacity: capacity({ outfits_spare: 2 }),
      outfits: [
        outfitRow(),
        outfitRow({
          item_id: 'outfit-2',
          dweller_name: 'Bridget Parrish',
          room_name: null,
          room_tier: null,
        }),
      ],
    })
  )
  const wrapper = await mountBar()
  await wrapper.findAll('button')[1].trigger('click')

  const rows = wrapper.findAll('li')
  expect(rows).toHaveLength(2)
  expect(rows[0].text()).toBe('Bridget Parrish (lv 12 · Power Generator T3) ← Power armor +2 STR')
  expect(rows[1].text()).toBe('Bridget Parrish (lv 12) ← Power armor +2 STR')
  wrapper.unmount()
})

it('says how many rows are hidden only when the list is capped', async () => {
  respondWith(
    plan({
      capacity: capacity({ weapons_spare: 726 }),
      weapons: Array.from({ length: 20 }, (_, index) =>
        weaponRow({ item_id: `weapon-${index}`, dweller_name: `Dweller ${index}` })
      ),
    })
  )
  const capped = await mountBar()
  await capped.findAll('button')[0].trigger('click')
  expect(capped.text()).toContain('showing the first 20 of 726')
  capped.unmount()

  respondWith(plan({ capacity: capacity({ weapons_spare: 1 }) }))
  const complete = await mountBar()
  await complete.findAll('button')[0].trigger('click')
  expect(complete.text()).not.toContain('showing the first')
  complete.unmount()
})

it('renders nothing when the gear-plan request fails', async () => {
  vi.mocked(axios.get).mockRejectedValue(new Error('gear plan unavailable'))
  const wrapper = await mountBar()

  expect(wrapper.find('section').exists()).toBe(false)
  expect(wrapper.findAll('button')).toHaveLength(0)
  expect(wrapper.text()).toBe('')
  wrapper.unmount()
})

it('renders nothing when the whole plan is empty', async () => {
  respondWith({
    capacity: capacity({
      weapons_spare: 0,
      weapons_unarmed: 12,
      outfits_spare: 0,
      outfits_without: 8,
    }),
    weapons: [],
    outfits: [],
  })
  const wrapper = await mountBar()

  expect(wrapper.find('section').exists()).toBe(false)
  expect(wrapper.text()).toBe('')
  wrapper.unmount()
})
