import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../helpers/mocks'
import { mount } from '@vue/test-utils'
import QuestRushDialog from '@/modules/progression/components/QuestRushDialog.vue'
import type { VaultQuest } from '@/modules/progression/models/quest'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const quest = {
  id: 'quest-1',
  title: 'The Water Chip',
  short_description: 'Recover the water chip.',
  long_description: '',
  requirements: '',
  rewards: '100 caps',
  quest_type: 'main',
  quest_category: null,
  chain_id: null,
  chain_order: 0,
  previous_quest_id: null,
  next_quest_id: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  is_visible: true,
  is_completed: false,
  started_at: '2026-01-01T00:00:00Z',
  duration_minutes: 60,
  return_started_at: null,
  return_completes_at: null,
  // The server's quote for this rush, carried on the quest payload.
  rush_price_bottles: 3,
  quest_requirements: [],
  quest_rewards: [],
} as VaultQuest

/** The confirm screen for a rush; the price is whatever the server quoted on the quest. */
const mountDialog = (props: Record<string, unknown> = {}) =>
  mount(QuestRushDialog, {
    props: {
      show: true,
      quest: { ...quest },
      nukaColaCount: 5,
      ...props,
    },
    global: { stubs: { Teleport: { template: '<div><slot /></div>' } } },
  })

const actions = (wrapper: ReturnType<typeof mountDialog>) =>
  wrapper.findComponent({ name: 'TerminalModalActions' })

describe('QuestRushDialog', () => {
  it('states the price of the rush and the bottles left in storage', () => {
    const wrapper = mountDialog({ nukaColaCount: 5 })

    expect(wrapper.text()).toContain('3 Nuka-Cola bottles')
    expect(wrapper.text()).toContain('5 stored bottles')
  })

  it('says a quest without a server quote has no leg left to rush', () => {
    const wrapper = mountDialog({ quest: { ...quest, rush_price_bottles: null } })

    expect(wrapper.text()).toContain('no leg left to rush')
    expect(actions(wrapper).props('confirmDisabled')).toBe(true)
  })

  it('warns that a party that fails still spends the bottles', () => {
    const wrapper = mountDialog()

    expect(wrapper.text()).toContain('A party that fails still spends the bottles')
    expect(wrapper.text()).toContain('must retry the quest')
  })

  it('confirms and cancels through the shared terminal actions', async () => {
    const wrapper = mountDialog()
    const footer = actions(wrapper)

    await footer.get('.confirm').trigger('click')
    await footer.get('.cancel').trigger('click')

    expect(wrapper.emitted('confirm')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('blocks the confirm when the vault cannot cover the price', () => {
    const wrapper = mountDialog({ nukaColaCount: 1 })
    const footer = actions(wrapper)

    expect(footer.props('confirmDisabled')).toBe(true)
    expect(wrapper.get('[role="alert"]').text()).toContain('not have enough Nuka-Cola')
  })

  it('does not claim an unloaded count is zero', () => {
    const wrapper = mountDialog({ nukaColaCount: null })

    expect(wrapper.text()).toContain('count still loading')
    expect(actions(wrapper).props('confirmDisabled')).toBe(false)
  })

  it('shows the in-flight label while the rush is being settled', () => {
    const wrapper = mountDialog({ isSubmitting: true })

    expect(wrapper.text()).toContain('Rushing...')
    expect(actions(wrapper).props('confirmDisabled')).toBe(true)
  })
})
