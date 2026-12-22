import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import VaultVitalsDialog from '@/modules/vault/components/VaultVitalsDialog.vue'
import { getVaultVitals } from '@/modules/vault/api/vault'
import type { VaultVitalsHistory } from '@/modules/vault/api/vault'
import type { VitalsMetric } from '@/modules/vault/models/vitalsChart'

vi.mock('@iconify/vue/offline', () => ({
  Icon: { name: 'Icon', props: ['icon'], template: '<i class="mock-icon" />' },
}))

vi.mock('@/modules/vault/api/vault', () => ({
  getVaultVitals: vi.fn(),
}))

// The vendored dialog primitives portal to <body>; the rest of this suite's
// assertions are about what the dialog renders, so keep the tree inline.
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

interface SeriesOptions {
  sampledAt?: number[]
  power?: number
  powerMax?: number
}

function series(options: SeriesOptions = {}): VaultVitalsHistory {
  const sampledAt = options.sampledAt ?? [0, 300, 600, 900]
  return {
    bucket_seconds: 300,
    window_seconds: 6 * 3600,
    samples: sampledAt.map((stamp) => ({
      game_time: stamp,
      sampled_at: stamp,
      power: options.power ?? 80,
      power_max: options.powerMax ?? 100,
      food: 60,
      food_max: 120,
      water: 70,
      water_max: 140,
      happiness: 80,
      caps: 9999,
    })),
  }
}

function mountDialog(overrides: { initialMetric?: VitalsMetric } = {}): VueWrapper {
  return mount(VaultVitalsDialog, {
    props: { open: true, vaultId: 'vault-1', initialMetric: overrides.initialMetric ?? 'power' },
    global: { stubs },
  })
}

function tab(wrapper: VueWrapper, label: string) {
  const found = wrapper.findAll('[role="tab"]').find((node) => node.text() === label)
  if (!found) throw new Error(`No ${label} tab`)
  return found
}

async function selectWindow(wrapper: VueWrapper, label: string): Promise<void> {
  const node = tab(wrapper, label)
  // Reka tabs activate on pointer press, matching a real tab click.
  await node.trigger('mousedown')
  await node.trigger('click')
  await flushPromises()
}

describe('VaultVitalsDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedGetVaultVitals.mockResolvedValue(series())
  })

  it('loads the 6-hour window on open and renders four small multiples', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    expect(mockedGetVaultVitals).toHaveBeenCalledWith('vault-1', 6)
    const rows = wrapper.findAll('.vitals-row')
    expect(rows).toHaveLength(4)
    expect(rows.map((row) => row.text())).toEqual([
      expect.stringContaining('Power'),
      expect.stringContaining('Food'),
      expect.stringContaining('Water'),
      expect.stringContaining('Happiness'),
    ])
    // Current values come from the newest sample, not an average.
    expect(rows[0]!.text()).toContain('80 / 100')
    expect(rows[1]!.text()).toContain('60 / 120')
    expect(rows[2]!.text()).toContain('70 / 140')
    expect(rows[3]!.text()).toContain('80%')
    // Caps are sampled but deliberately not rendered in this widget.
    expect(wrapper.text()).not.toContain('9,999')
    expect(wrapper.text()).not.toContain('Caps')
    wrapper.unmount()
  })

  it('refetches the 24-hour window when the 24H tab is selected', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    await selectWindow(wrapper, '24H')

    expect(mockedGetVaultVitals).toHaveBeenLastCalledWith('vault-1', 24)
    wrapper.unmount()
  })

  it('shows a skeleton only until the first series arrives', async () => {
    let resolveFirst!: (value: VaultVitalsHistory) => void
    mockedGetVaultVitals.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve
        })
    )

    const wrapper = mountDialog()
    expect(wrapper.findAll('.vitals-skeleton')).toHaveLength(1)
    expect(wrapper.findAll('.vitals-row')).toHaveLength(0)

    resolveFirst(series())
    await flushPromises()

    expect(wrapper.findAll('.vitals-skeleton')).toHaveLength(0)
    expect(wrapper.findAll('.vitals-row')).toHaveLength(4)
    wrapper.unmount()
  })

  it('keeps the last good series visible while another window loads', async () => {
    let resolveSecond!: (value: VaultVitalsHistory) => void
    mockedGetVaultVitals.mockResolvedValueOnce(series()).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecond = resolve
        })
    )

    const wrapper = mountDialog()
    await flushPromises()
    expect(wrapper.findAll('.vitals-row')).toHaveLength(4)

    await tab(wrapper, '24H').trigger('mousedown')
    await flushPromises()

    expect(wrapper.findAll('.vitals-skeleton')).toHaveLength(0)
    expect(wrapper.findAll('.vitals-row')).toHaveLength(4)

    resolveSecond(series({ sampledAt: [0, 300, 600] }))
    await flushPromises()
    expect(mockedGetVaultVitals).toHaveBeenLastCalledWith('vault-1', 24)
    wrapper.unmount()
  })

  it('explains an empty series instead of drawing an empty chart', async () => {
    mockedGetVaultVitals.mockResolvedValue({
      bucket_seconds: 300,
      window_seconds: 6 * 3600,
      samples: [],
    })

    const wrapper = mountDialog()
    await flushPromises()

    expect(wrapper.text()).toContain('No history yet — samples begin with the next tick.')
    expect(wrapper.findAll('.vitals-row')).toHaveLength(0)
    wrapper.unmount()
  })

  it('surfaces a failed load and retries the current window', async () => {
    mockedGetVaultVitals
      .mockRejectedValueOnce(new Error('history backend down'))
      .mockResolvedValueOnce(series())

    const wrapper = mountDialog()
    await flushPromises()

    const alert = wrapper.get('[role="alert"]')
    expect(alert.text()).toContain('Vitals history unavailable')
    expect(alert.text()).toContain('history backend down')

    await alert.get('button').trigger('click')
    await flushPromises()

    expect(mockedGetVaultVitals).toHaveBeenCalledTimes(2)
    expect(mockedGetVaultVitals).toHaveBeenLastCalledWith('vault-1', 6)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.findAll('.vitals-row')).toHaveLength(4)
    wrapper.unmount()
  })

  it('breaks every sparkline where a pause leaves a hole', async () => {
    // 0, 300, then a long pause, then 3000, 3300: two runs per metric.
    mockedGetVaultVitals.mockResolvedValue(series({ sampledAt: [0, 300, 3000, 3300] }))

    const wrapper = mountDialog()
    await flushPromises()

    expect(wrapper.findAll('.vitals-row')).toHaveLength(4)
    // Four metrics x two contiguous runs.
    expect(wrapper.findAll('.vitals-line')).toHaveLength(8)
    expect(wrapper.findAll('.vitals-area')).toHaveLength(8)
    for (const path of wrapper.findAll('.vitals-line')) {
      expect(path.attributes('d')).not.toMatch(/NaN|Infinity/)
    }
    wrapper.unmount()
  })

  it('draws a dot rather than a line for a single sample', async () => {
    mockedGetVaultVitals.mockResolvedValue(series({ sampledAt: [600] }))

    const wrapper = mountDialog()
    await flushPromises()

    expect(wrapper.findAll('.vitals-dot')).toHaveLength(4)
    expect(wrapper.findAll('.vitals-line')).toHaveLength(0)
    wrapper.unmount()
  })

  it('highlights the metric the dialog was opened from', async () => {
    const wrapper = mountDialog({ initialMetric: 'water' })
    await flushPromises()

    const highlighted = wrapper.findAll('.vitals-row-highlighted')
    expect(highlighted).toHaveLength(1)
    expect(highlighted[0]!.text()).toContain('Water')
    wrapper.unmount()
  })
})
