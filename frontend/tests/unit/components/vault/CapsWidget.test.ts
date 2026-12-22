import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import CapsWidget from '@/modules/vault/components/widgets/CapsWidget.vue'
import { getVaultVitals } from '@/modules/vault/api/vault'
import type { VaultVitalsHistory } from '@/modules/vault/api/vault'

vi.mock('@iconify/vue/offline', () => ({
  Icon: { name: 'Icon', props: ['icon'], template: '<i class="mock-icon" />' },
}))

vi.mock('@/modules/vault/api/vault', () => ({
  getVaultVitals: vi.fn(),
}))

const stubs = {
  Dialog: {
    props: ['open'],
    emits: ['update:open'],
    template: '<div v-if="open" class="mock-dialog"><slot /></div>',
  },
  DialogContent: { template: '<div><slot /></div>' },
  DialogHeader: { template: '<header><slot /></header>' },
  DialogTitle: { template: '<h2><slot /></h2>' },
  DialogDescription: { template: '<p><slot /></p>' },
}

const mockedGetVaultVitals = vi.mocked(getVaultVitals)

/**
 * Two readings six game-hours apart: 12,000 → 15,000 caps. `sampled_at` stays on
 * the bucket cadence so the chart draws one unbroken line.
 */
function history(caps: [number, number] = [12000, 15000]): VaultVitalsHistory {
  return {
    bucket_seconds: 300,
    window_seconds: 6 * 3600,
    samples: [
      {
        game_time: 0,
        sampled_at: 0,
        power: 80,
        power_max: 100,
        food: 60,
        food_max: 120,
        water: 70,
        water_max: 140,
        happiness: 80,
        caps: caps[0],
      },
      {
        game_time: 6 * 3600,
        sampled_at: 300,
        power: 80,
        power_max: 100,
        food: 60,
        food_max: 120,
        water: 70,
        water_max: 140,
        happiness: 80,
        caps: caps[1],
      },
    ],
  }
}

function mountWidget(): VueWrapper {
  return mount(CapsWidget, {
    props: { open: true, vaultId: 'vault-1' },
    global: { stubs },
  })
}

describe('CapsWidget', () => {
  beforeEach(() => {
    mockedGetVaultVitals.mockReset()
    mockedGetVaultVitals.mockResolvedValue(history())
  })

  it('loads the vitals series for the vault and window it was opened for', async () => {
    mountWidget()
    await flushPromises()

    expect(mockedGetVaultVitals).toHaveBeenCalledWith('vault-1', 6)
  })

  it('shows the current balance and the movement that produced it', async () => {
    const wrapper = mountWidget()
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('15,000')
    expect(text).toContain('+3,000')
    expect(text).toContain('in 6.0 game-hours')
    expect(text).toContain('+500 per game-hour')
  })

  it('counts the rate in game-hours, not wall-clock hours', async () => {
    const series = history()
    // Ten game-hours for the same rise: the rate must halve.
    series.samples[1]!.game_time = 10 * 3600
    mockedGetVaultVitals.mockResolvedValue(series)

    const wrapper = mountWidget()
    await flushPromises()

    expect(wrapper.text()).toContain('in 10.0 game-hours')
    expect(wrapper.text()).toContain('+300 per game-hour')
  })

  it('marks a losing window as a warning, not a success', async () => {
    mockedGetVaultVitals.mockResolvedValue(history([15000, 12000]))
    const wrapper = mountWidget()
    await flushPromises()

    const delta = wrapper.find('.text-warning')
    expect(delta.exists()).toBe(true)
    expect(delta.text()).toContain('−3,000')
  })

  it('draws one line per contiguous run and a dot for a lone reading', async () => {
    const wrapper = mountWidget()
    await flushPromises()

    expect(wrapper.findAll('.caps-line')).toHaveLength(1)
    expect(wrapper.findAll('.caps-area')).toHaveLength(1)

    mockedGetVaultVitals.mockResolvedValue({
      bucket_seconds: 300,
      window_seconds: 6 * 3600,
      samples: [history().samples[0]!],
    })
    const single = mountWidget()
    await flushPromises()

    expect(single.findAll('.caps-line')).toHaveLength(0)
    expect(single.findAll('.caps-dot')).toHaveLength(1)
    expect(single.text()).toContain('a rate needs two')
  })

  it('never shows the previous vault ledger after switching', async () => {
    mockedGetVaultVitals.mockResolvedValueOnce(history([12000, 15000]))
    const wrapper = mountWidget()
    await flushPromises()
    expect(wrapper.text()).toContain('15,000')

    let resolveNew: (value: VaultVitalsHistory) => void = () => {}
    const newAnswer = new Promise<VaultVitalsHistory>((resolve) => {
      resolveNew = resolve
    })
    mockedGetVaultVitals.mockImplementationOnce(() => newAnswer)

    await wrapper.setProps({ vaultId: 'vault-2' })
    await flushPromises()

    // The old curve must be gone the moment the vault changes, not merely stale:
    // abandoning it is what keeps one vault's balance off another's screen.
    expect(wrapper.find('.vault-widget-skeleton').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('15,000')

    resolveNew(history([100, 200]))
    await flushPromises()
    expect(wrapper.text()).toContain('200')
    expect(wrapper.text()).not.toContain('15,000')
  })

  it('names the window that is loaded, not the one still loading', async () => {
    let resolveSecond: (value: VaultVitalsHistory) => void = () => {}
    mockedGetVaultVitals
      .mockResolvedValueOnce(history())
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve
          })
      )
    const wrapper = mountWidget()
    await flushPromises()

    const tab = wrapper.findAll('[role="tab"]').find((node) => node.text() === '24H')
    if (!tab) throw new Error('No 24H tab')
    await tab.trigger('mousedown')
    await tab.trigger('click')
    await flushPromises()

    // The 6H curve is still on screen, so the label must still say 6H.
    expect(wrapper.find('[role="img"]').attributes('aria-label')).toContain('last 6H')

    resolveSecond({ ...history(), window_seconds: 24 * 3600 })
    await flushPromises()
    expect(wrapper.find('[role="img"]').attributes('aria-label')).toContain('last 24H')
  })

  it('refetches when another window is chosen', async () => {
    const wrapper = mountWidget()
    await flushPromises()

    const tab = wrapper.findAll('[role="tab"]').find((node) => node.text() === '24H')
    if (!tab) throw new Error('No 24H tab')
    await tab.trigger('mousedown')
    await tab.trigger('click')
    await flushPromises()

    expect(mockedGetVaultVitals).toHaveBeenLastCalledWith('vault-1', 24)
  })

  it('says so when the vault has no samples yet', async () => {
    mockedGetVaultVitals.mockResolvedValue({
      bucket_seconds: 300,
      window_seconds: 6 * 3600,
      samples: [],
    })
    const wrapper = mountWidget()
    await flushPromises()

    expect(wrapper.text()).toContain('No history yet')
  })

  it('reports a failed load and retries on demand', async () => {
    mockedGetVaultVitals.mockRejectedValueOnce(new Error('backend down'))
    const wrapper = mountWidget()
    await flushPromises()

    expect(wrapper.find('[role="alert"]').text()).toContain('backend down')

    await wrapper.find('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(mockedGetVaultVitals).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('15,000')
  })
})
