import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import PopulationWidget from '@/modules/vault/components/widgets/PopulationWidget.vue'
import { getVaultPopulation, type VaultPopulation } from '@/modules/vault/api/vault'

vi.mock('@/modules/vault/api/vault', () => ({
  getVaultPopulation: vi.fn(),
}))

// The vendored dialog primitives portal to <body>; assertions here are about the
// content, so keep the tree inline.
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

const mockedGetVaultPopulation = vi.mocked(getVaultPopulation)

function buckets(counts: Record<string, number>) {
  return Object.entries(counts).map(([key, count]) => ({ key, count }))
}

function summary(overrides: Partial<VaultPopulation> = {}): VaultPopulation {
  return {
    total: 6,
    capacity: 10,
    awaiting_revival: 0,
    by_age_group: buckets({ child: 1, teen: 0, adult: 4, elder: 1 }),
    by_gender: buckets({ male: 4, female: 2 }),
    by_race: buckets({ human: 4, ghoul: 1, super_mutant: 1, synth: 0 }),
    by_rarity: buckets({ common: 4, rare: 1, legendary: 1 }),
    by_status: buckets({ idle: 2, working: 3, exploring: 1 }),
    ...overrides,
  }
}

function mountWidget(): VueWrapper {
  return mount(PopulationWidget, {
    props: { open: true, vaultId: 'vault-1' },
    global: { stubs },
  })
}

describe('PopulationWidget', () => {
  beforeEach(() => {
    mockedGetVaultPopulation.mockReset()
    mockedGetVaultPopulation.mockResolvedValue(summary())
  })

  it('loads the summary for the vault it was opened for', async () => {
    mountWidget()
    await flushPromises()

    expect(mockedGetVaultPopulation).toHaveBeenCalledWith('vault-1')
  })

  it('counts beds held for revival as used', async () => {
    mockedGetVaultPopulation.mockResolvedValue(summary({ awaiting_revival: 1 }))
    const wrapper = mountWidget()
    await flushPromises()

    expect(wrapper.text()).toContain('70% of capacity')
    expect(wrapper.text().replace(/\s+/g, ' ')).toContain('1 bed held for revival')
  })

  it('shows the roster against capacity', async () => {
    const wrapper = mountWidget()
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('6')
    expect(text).toContain('/ 10 dwellers')
    expect(text).toContain('60% of capacity')
  })

  it('renders a donut per dimension with readable labels', async () => {
    const wrapper = mountWidget()
    await flushPromises()

    const labels = wrapper.findAll('[role="img"]').map((ring) => ring.attributes('aria-label'))
    expect(labels).toEqual([
      'Dwellers by age group',
      'Dwellers by gender',
      'Dwellers by race',
      'Dwellers by rarity',
    ])
    const text = wrapper.text()
    expect(text).toContain('Adults')
    expect(text).toContain('Ghouls')
    expect(text).toContain('Super mutants')
    expect(text).toContain('Legendary')
    // Empty slices are absent from both ring and legend.
    expect(text).not.toContain('Synths')
  })

  it('lists what the dwellers are doing, omitting empty statuses', async () => {
    const wrapper = mountWidget()
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('Working')
    expect(text).toContain('Doing what')
    expect(text).not.toContain('Fighting')
  })

  it('says so when the vault has no dwellers', async () => {
    mockedGetVaultPopulation.mockResolvedValue(
      summary({
        total: 0,
        capacity: 0,
        by_age_group: buckets({ child: 0, teen: 0, adult: 0, elder: 0 }),
        by_gender: buckets({ male: 0, female: 0 }),
        by_race: buckets({ human: 0, ghoul: 0, super_mutant: 0, synth: 0 }),
        by_rarity: buckets({ common: 0, rare: 0, legendary: 0 }),
        by_status: buckets({ idle: 0 }),
      })
    )
    const wrapper = mountWidget()
    await flushPromises()

    expect(wrapper.text()).toContain('No dwellers yet')
  })

  it('clears the previous vault roster while the next one loads', async () => {
    let resolveSecond: (value: VaultPopulation) => void = () => {}
    mockedGetVaultPopulation.mockResolvedValueOnce(summary()).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecond = resolve
        })
    )
    const wrapper = mountWidget()
    await flushPromises()
    expect(wrapper.text()).toContain('/ 10 dwellers')

    await wrapper.setProps({ vaultId: 'vault-2' })
    await flushPromises()

    // The old roster must not sit there looking like the new vault's.
    expect(wrapper.text()).not.toContain('/ 10 dwellers')
    expect(wrapper.find('.vault-widget-skeleton').exists()).toBe(true)

    resolveSecond(summary({ total: 3, capacity: 5 }))
    await flushPromises()

    expect(wrapper.text()).toContain('/ 5 dwellers')
  })

  it('never shows the previous vault roster after switching', async () => {
    mockedGetVaultPopulation.mockResolvedValueOnce(summary({ total: 6, capacity: 10 }))
    const wrapper = mountWidget()
    await flushPromises()
    expect(wrapper.text()).toContain('/ 10 dwellers')

    let resolveNew: (value: VaultPopulation) => void = () => {}
    const newAnswer = new Promise<VaultPopulation>((resolve) => {
      resolveNew = resolve
    })
    mockedGetVaultPopulation.mockImplementationOnce(() => newAnswer)

    await wrapper.setProps({ vaultId: 'vault-2' })
    await flushPromises()

    // Skeleton, not the previous vault's roster dressed as this one's.
    expect(wrapper.find('.vault-widget-skeleton').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('/ 10 dwellers')

    resolveNew(summary({ total: 3, capacity: 7 }))
    await flushPromises()
    expect(wrapper.text()).toContain('/ 7 dwellers')
  })

  it('reports a failed load and retries on demand', async () => {
    mockedGetVaultPopulation.mockRejectedValueOnce(new Error('backend down'))
    const wrapper = mountWidget()
    await flushPromises()

    expect(wrapper.find('[role="alert"]').text()).toContain('backend down')

    await wrapper.find('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(mockedGetVaultPopulation).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('/ 10 dwellers')
  })
})
