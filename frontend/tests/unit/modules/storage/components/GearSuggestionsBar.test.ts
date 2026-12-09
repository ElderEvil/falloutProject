import { beforeEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import axios from '@/core/plugins/axios'
import GearSuggestionsBar from '@/modules/storage/components/GearSuggestionsBar.vue'

vi.mock('@/core/plugins/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }))

const suggestion = (overrides: Record<string, unknown> = {}) => ({
  item_id: 'item-1',
  kind: 'weapon',
  item_name: 'Hunting Rifle',
  dweller_id: 'dweller-1',
  dweller_name: 'Lucy',
  gain_label: '+28 damage',
  gain_value: 28,
  ...overrides,
})

const suggestions = [
  suggestion(),
  suggestion({
    item_id: 'item-2',
    kind: 'outfit',
    item_name: 'Lab Coat',
    dweller_id: 'dweller-2',
    dweller_name: 'Norm',
    gain_label: '+2 INT',
    gain_value: 2,
  }),
]

const respondWith = (count: number, rows: Record<string, unknown>[]) =>
  vi.mocked(axios.get).mockResolvedValue({ data: { count, suggestions: rows } })

async function mountBar() {
  const wrapper = mount(GearSuggestionsBar, { props: { vaultId: 'vault-1' } })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

it('renders nothing at all when no item would improve someone', async () => {
  respondWith(0, [])
  const wrapper = await mountBar()

  expect(wrapper.find('section').exists()).toBe(false)
  expect(wrapper.find('button').exists()).toBe(false)
  expect(wrapper.text()).toBe('')
  wrapper.unmount()
})

it.each([
  [1, suggestions.slice(0, 1), '1 unassigned item would improve someone'],
  [4, suggestions, '4 unassigned items would improve someone'],
] as const)('shows the collapsed summary for count %i', async (count, rows, sentence) => {
  respondWith(count, rows as unknown as Record<string, unknown>[])
  const wrapper = await mountBar()

  expect(wrapper.text()).toContain(sentence)
  expect(wrapper.find('button').attributes('aria-expanded')).toBe('false')
  wrapper.unmount()
})

it('stays collapsed until the summary line is clicked', async () => {
  respondWith(2, suggestions)
  const wrapper = await mountBar()

  expect(wrapper.find('ul').exists()).toBe(false)
  await wrapper.find('button').trigger('click')
  expect(wrapper.find('ul').exists()).toBe(true)
  expect(wrapper.find('button').attributes('aria-expanded')).toBe('true')
  wrapper.unmount()
})

it('lists every suggested item, dweller and gain once expanded', async () => {
  respondWith(2, suggestions)
  const wrapper = await mountBar()
  await wrapper.find('button').trigger('click')

  const rows = wrapper.findAll('li')
  expect(rows).toHaveLength(suggestions.length)
  for (const [index, value] of suggestions.entries()) {
    expect(rows[index].text()).toContain(value.item_name)
    expect(rows[index].text()).toContain(value.dweller_name)
    expect(rows[index].text()).toContain(value.gain_label)
  }
  wrapper.unmount()
})

it('says how many are hidden only when the list is capped', async () => {
  respondWith(4, suggestions)
  const capped = await mountBar()
  await capped.find('button').trigger('click')
  expect(capped.text()).toContain('showing the first 2')
  capped.unmount()

  respondWith(2, suggestions)
  const complete = await mountBar()
  await complete.find('button').trigger('click')
  expect(complete.text()).not.toContain('showing the first')
  complete.unmount()
})

it('renders nothing when the suggestion request fails', async () => {
  vi.mocked(axios.get).mockRejectedValue(new Error('suggestions unavailable'))
  const wrapper = await mountBar()

  expect(wrapper.find('section').exists()).toBe(false)
  expect(wrapper.text()).toBe('')
  expect(wrapper.text()).not.toContain('suggestions unavailable')
  wrapper.unmount()
})
