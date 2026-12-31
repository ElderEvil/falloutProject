import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock, createToastMock } from '../../helpers/mocks'
import { flushPromises, mount, type MountingOptions, type VueWrapper } from '@vue/test-utils'
import CraftingPanel from '@/modules/crafting/components/CraftingPanel.vue'
import { craftingService } from '@/modules/crafting/services/craftingService'
import type { CraftingOrder, CraftingRecipe } from '@/modules/crafting/models/crafting'

const mockToast = createToastMock()
const mockPlaySound = vi.fn()

const invalidateVaultProjections = vi.hoisted(() => vi.fn())

vi.mock('@/modules/vault/stores/vault', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/vault/stores/vault')>()
  return { ...actual, invalidateVaultProjections }
})

vi.mock('@/core/composables/useToast', () => ({ useToast: () => mockToast }))
vi.mock('@/core/composables/useSound', () => ({
  useSound: () => ({ playSound: mockPlaySound }),
}))
vi.mock('@/modules/crafting/services/craftingService', () => ({
  craftingService: {
    listRecipes: vi.fn(),
    listOrders: vi.fn(),
    startOrder: vi.fn(),
    cancelOrder: vi.fn(),
    collectOrder: vi.fn(),
  },
}))
vi.mock('@iconify/vue/offline', () =>
  createIconifyMock({ template: '<i class="icon" :data-icon="icon" />' })
)

const recipe = (overrides: Partial<CraftingRecipe> = {}): CraftingRecipe =>
  ({
    name: 'Pipe pistol',
    item_type: 'weapon',
    rarity: 'common',
    value: 20,
    stat: 'agility',
    junk_types: ['circuitry', 'steel'],
    junk_materials: { common: 3 },
    available_junk: { common: 5 },
    ability_sum: 0,
    duration_seconds: 3600,
    junk_cost: 3,
    caps_cost: 0,
    can_craft: true,
    missing_junk: 0,
    has_junk: true,
    unlocked: true,
    unlock_hint: null,
    ...overrides,
  }) as CraftingRecipe

const order = (overrides: Partial<CraftingOrder> = {}): CraftingOrder =>
  ({
    id: 'order-1',
    room_id: 'room-1',
    item_name: 'Pipe pistol',
    item_type: 'weapon',
    rarity: 'common',
    status: 'active',
    progress: 0,
    started_at: new Date(Date.now() - 10_000).toISOString(),
    estimated_completion_at: new Date(Date.now() + 60_000).toISOString(),
    completed_at: null,
    junk_spent: 3,
    caps_spent: 0,
    required_stat: 'agility',
    ability_sum_at_start: 0,
    ...overrides,
  }) as CraftingOrder

// A short recipe the workshop cannot afford: missing one rare material.
const shortRecipe = () =>
  recipe({
    can_craft: false,
    junk_materials: { common: 3, rare: 3 },
    available_junk: { common: 3, rare: 0 },
    missing_junk: 3,
  })

type CraftingPanelProps = InstanceType<typeof CraftingPanel>['$props']
type MountOptions = Omit<MountingOptions<typeof CraftingPanel>, 'props'>

const mountPanel = (props: Partial<CraftingPanelProps> = {}, options: MountOptions = {}) =>
  mount(CraftingPanel, {
    ...options,
    props: { vaultId: 'vault-1', itemType: 'weapon', ...props } as CraftingPanelProps,
  })

/** The usual start: the workshop resolved its recipe and queue reads. */
const mountLoaded = async (props: Partial<CraftingPanelProps> = {}) => {
  const wrapper = mountPanel(props)
  await flushPromises()
  return wrapper
}

// The filter bar's shadcn SelectTrigger is also a <button>, so target actions by
// label rather than by DOM position.
function findButton(wrapper: VueWrapper, label: string) {
  const found = wrapper.findAll('button').find((button) => button.text().includes(label))
  if (!found) throw new Error(`No button labelled "${label}"`)
  return found
}

describe('CraftingPanel', () => {
  afterEach(() => vi.useRealTimers())

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(craftingService.listRecipes).mockResolvedValue([recipe()])
    vi.mocked(craftingService.listOrders).mockResolvedValue([])
    vi.mocked(craftingService.startOrder).mockResolvedValue(order())
    vi.mocked(craftingService.collectOrder).mockResolvedValue({
      item_type: 'weapon',
      item_id: 'item-1',
      name: 'Pipe pistol',
      rarity: 'common',
      junk_spent: 3,
      caps_spent: 0,
    })
  })

  it('loads recipes for the workshop', async () => {
    const wrapper = await mountLoaded()

    expect(craftingService.listRecipes).toHaveBeenCalledWith('vault-1', 'weapon')
    expect(wrapper.text()).toContain('Pipe pistol')
    expect(wrapper.text()).toContain('5/3 common')
    expect(wrapper.text()).toContain('1h')
  })

  it('flags a material shortfall, explains it and blocks the start', async () => {
    vi.mocked(craftingService.listRecipes).mockResolvedValue([shortRecipe()])
    const wrapper = await mountLoaded()

    expect(wrapper.text()).toContain('0/3 rare')
    expect(findButton(wrapper, 'Start').attributes('disabled')).toBeDefined()
  })

  it('filters schematics by rarity, craftability and name', async () => {
    vi.mocked(craftingService.listRecipes).mockResolvedValue([
      recipe({ name: 'Pipe pistol', rarity: 'common', can_craft: true, has_junk: true }),
      recipe({
        name: 'Baseball bat',
        rarity: 'rare',
        can_craft: false,
        has_junk: false,
        junk_materials: { common: 3, rare: 3 },
      }),
    ])
    const wrapper = await mountLoaded()

    expect(wrapper.text()).toContain('Pipe pistol')
    expect(wrapper.text()).toContain('Baseball bat')

    await wrapper.findAll('input[type="checkbox"]')[0].setValue(true)
    expect(wrapper.text()).toContain('Pipe pistol')
    expect(wrapper.text()).not.toContain('Baseball bat')

    await wrapper.find('input[type="search"]').setValue('baseball')
    expect(wrapper.text()).toContain('No schematics match those filters')
  })

  it('shows the stat each schematic keys off, and the crew total in the queue', async () => {
    vi.mocked(craftingService.listRecipes).mockResolvedValue([recipe({ stat: 'perception' })])
    vi.mocked(craftingService.listOrders).mockResolvedValue([
      order({ required_stat: 'agility', ability_sum_at_start: 14 }),
    ])
    const wrapper = await mountLoaded()

    expect(wrapper.text()).toContain('PER')
    expect(wrapper.find('[data-icon="mdi:run-fast"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('AGI 14')
  })

  it('shows the crafted item stats, not just the recipe price', async () => {
    vi.mocked(craftingService.listRecipes).mockResolvedValue([
      recipe({ name: '10mm pistol', damage_min: 8, damage_max: 18 }),
      recipe({
        name: 'NCR Ranger outfit',
        item_type: 'outfit',
        damage_min: null,
        damage_max: null,
        special: { perception: 4, charisma: 2 },
      }),
      recipe({ name: 'Christmas theme', item_type: 'theme', damage_min: null, damage_max: null }),
    ])
    const wrapper = await mountLoaded()

    expect(wrapper.text()).toContain('DMG 8–18')
    expect(wrapper.text()).toContain('+4 PER · +2 CHA')
  })

  it('handles a fixed damage value without a range', async () => {
    vi.mocked(craftingService.listRecipes).mockResolvedValue([
      recipe({ damage_min: 7, damage_max: 7 }),
    ])
    const wrapper = await mountLoaded()

    expect(wrapper.text()).toContain('DMG 7')
    expect(wrapper.text()).not.toContain('DMG 7–7')
  })

  it('queues an order, refreshes and reports it', async () => {
    const wrapper = await mountLoaded()

    await findButton(wrapper, 'Start').trigger('click')
    await flushPromises()

    expect(craftingService.startOrder).toHaveBeenCalledWith('vault-1', 'Pipe pistol', 'weapon')
    expect(mockToast.success).toHaveBeenCalledWith(expect.stringContaining('Pipe pistol'))
    expect(mockPlaySound).toHaveBeenCalledWith('craftStartWeapon', 'sfx')
    expect(invalidateVaultProjections).toHaveBeenCalledWith('vault-1')
    expect(wrapper.emitted('crafted')).toHaveLength(1)
  })

  it('keeps the schematics on screen while the post-craft refresh is in flight', async () => {
    const wrapper = await mountLoaded()
    let landRefresh!: (value: unknown[]) => void
    vi.mocked(craftingService.listRecipes).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          landRefresh = resolve
        })
    )

    await findButton(wrapper, 'Start').trigger('click')
    await flushPromises()

    expect(wrapper.text()).not.toContain('Loading schematics')
    expect(wrapper.text()).toContain('Pipe pistol')

    landRefresh([])
    await flushPromises()
  })

  it('shows the queued order before the refresh lands', async () => {
    const wrapper = await mountLoaded()
    let landOrders!: (value: unknown[]) => void
    vi.mocked(craftingService.listOrders).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          landOrders = resolve
        })
    )
    vi.mocked(craftingService.startOrder).mockResolvedValue(
      order({ id: 'new-1', item_name: 'Pipe pistol', status: 'active' })
    )

    await findButton(wrapper, 'Start').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Queue')
    expect(wrapper.text()).toContain('Pipe pistol')

    landOrders([])
    await flushPromises()
  })

  it('surfaces a failed start without emitting crafted', async () => {
    vi.mocked(craftingService.startOrder).mockRejectedValue(new Error('Storage is full'))
    const wrapper = await mountLoaded()

    await findButton(wrapper, 'Start').trigger('click')
    await flushPromises()

    expect(mockToast.error).toHaveBeenCalled()
    expect(mockPlaySound).not.toHaveBeenCalled()
    expect(invalidateVaultProjections).not.toHaveBeenCalled()
    expect(wrapper.emitted('crafted')).toBeUndefined()
  })

  it('shows only this workshop type in the queue', async () => {
    vi.mocked(craftingService.listOrders).mockResolvedValue([
      order({ id: 'w-1', item_type: 'weapon', item_name: 'Pipe pistol' }),
      order({ id: 'o-1', item_type: 'outfit', item_name: 'Mechanic jumpsuit' }),
    ])
    const wrapper = await mountLoaded()

    expect(wrapper.text()).toContain('Pipe pistol')
    expect(wrapper.text()).not.toContain('Mechanic jumpsuit')
  })

  it('lists the queue in bench order and marks waiting orders as queued', async () => {
    vi.mocked(craftingService.listOrders).mockResolvedValue([
      order({
        id: 'waiting',
        item_name: 'Waiting rifle',
        started_at: new Date(Date.now() + 120_000).toISOString(),
        estimated_completion_at: new Date(Date.now() + 180_000).toISOString(),
      }),
      order({ id: 'running', item_name: 'Running pistol' }),
    ])
    const wrapper = await mountLoaded()

    const text = wrapper.text()
    expect(text.indexOf('Running pistol')).toBeLessThan(text.indexOf('Waiting rifle'))
    expect(text).toContain('Queued · starts in 2m')
  })

  it('keeps a waiting order at zero progress until the bench reaches it', async () => {
    vi.mocked(craftingService.listOrders).mockResolvedValue([
      order({
        id: 'waiting',
        item_name: 'Waiting rifle',
        started_at: new Date(Date.now() + 120_000).toISOString(),
        estimated_completion_at: new Date(Date.now() + 180_000).toISOString(),
      }),
    ])
    const wrapper = await mountLoaded()

    expect(wrapper.find('.queue-ready').exists()).toBe(false)
    expect(wrapper.text()).toContain('0%')
  })

  it('shows the queue with a live progress bar and no Collect before the order finishes', async () => {
    vi.mocked(craftingService.listOrders).mockResolvedValue([
      order({ status: 'active', progress: 0.5 }),
    ])
    const wrapper = await mountLoaded()

    expect(wrapper.text()).toContain('Queue')
    expect(wrapper.text()).not.toContain('Collect')
    const bar = wrapper.find('[role="progressbar"]')
    expect(bar.exists()).toBe(true)
    expect(bar.attributes('aria-valuenow')).toBe('50')
    expect(wrapper.text()).toContain('50%')
  })

  it.each([
    ['legacy UTC', '2026-11-06T12:00:00', '2026-11-06T12:02:00'],
    ['space-separated UTC', '2026-11-06 12:00:00', '2026-11-06 12:02:00'],
    ['UTC Z', '2026-11-06T12:00:00Z', '2026-11-06T12:02:00Z'],
    ['positive offset', '2026-11-06T17:45:00+05:45', '2026-11-06T17:47:00+05:45'],
    ['negative offset', '2026-11-06T08:00:00-04:00', '2026-11-06T08:02:00-04:00'],
  ])('keeps queue progress and countdown consistent for %s after reload', async (_, start, end) => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-11-06T12:01:00Z'))
    vi.mocked(craftingService.listOrders).mockResolvedValue([
      order({ started_at: start, estimated_completion_at: end, progress: 0.1 }),
    ])
    const wrapper = await mountLoaded()

    expect(wrapper.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('50')
    expect(wrapper.text()).toContain('50%')
    expect(wrapper.text()).toContain('1m 0s')

    await vi.advanceTimersByTimeAsync(30_000)
    expect(wrapper.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('75')
    expect(wrapper.text()).toContain('30s')
    wrapper.unmount()

    // A reload mid-countdown must agree with the live view, not restart the clock.
    const reloaded = await mountLoaded()
    expect(reloaded.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('75')
    expect(reloaded.text()).toContain('30s')
  })

  it('cancels an active order and refreshes the queue', async () => {
    vi.mocked(craftingService.listOrders).mockResolvedValue([order({ status: 'active' })])
    vi.mocked(craftingService.cancelOrder).mockResolvedValue(order({ status: 'cancelled' }))
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const wrapper = await mountLoaded()

    const cancel = findButton(wrapper, 'Cancel')
    await cancel.trigger('click')
    await flushPromises()

    expect(confirmSpy).not.toHaveBeenCalled()
    expect(craftingService.cancelOrder).not.toHaveBeenCalled()
    const dialog = wrapper.findComponent({ name: 'TerminalConfirmation' })
    expect(dialog.props('open')).toBe(true)
    dialog.vm.$emit('cancel')
    await flushPromises()
    expect(craftingService.cancelOrder).not.toHaveBeenCalled()

    await cancel.trigger('click')
    dialog.vm.$emit('confirm')
    await flushPromises()
    expect(craftingService.cancelOrder).toHaveBeenCalledWith('vault-1', 'order-1')
    expect(mockPlaySound).toHaveBeenCalledWith('craftCancel', 'ui')
    expect(mockToast.success).toHaveBeenCalledWith(expect.stringContaining('refunded'))
    expect(invalidateVaultProjections).toHaveBeenCalledWith('vault-1')
    expect(craftingService.listOrders).toHaveBeenCalledTimes(2)
    confirmSpy.mockRestore()
  })

  it('collects a finished order', async () => {
    vi.mocked(craftingService.listOrders).mockResolvedValue([
      order({ status: 'completed', progress: 1 }),
    ])
    const wrapper = await mountLoaded()

    await findButton(wrapper, 'Collect').trigger('click')
    await flushPromises()

    expect(craftingService.collectOrder).toHaveBeenCalledWith('vault-1', 'order-1')
    expect(mockPlaySound).toHaveBeenCalledWith('success', 'ui')
    expect(invalidateVaultProjections).toHaveBeenCalledWith('vault-1')
    expect(wrapper.emitted('crafted')).toHaveLength(1)
  })

  it('stays silent when collecting fails', async () => {
    vi.mocked(craftingService.listOrders).mockResolvedValue([
      order({ status: 'completed', progress: 1 }),
    ])
    vi.mocked(craftingService.collectOrder).mockRejectedValue(new Error('Order vanished'))
    const wrapper = await mountLoaded()

    await findButton(wrapper, 'Collect').trigger('click')
    await flushPromises()

    expect(mockToast.error).toHaveBeenCalled()
    expect(mockPlaySound).not.toHaveBeenCalled()
    expect(invalidateVaultProjections).not.toHaveBeenCalled()
  })

  it('shows the empty state when nothing is craftable', async () => {
    vi.mocked(craftingService.listRecipes).mockResolvedValue([])
    const wrapper = await mountLoaded()

    expect(wrapper.text()).toContain('No craftable weapons are catalogued')
  })

  it('ignores a stale response when the workshop changes mid-flight', async () => {
    let resolveFirst: (value: CraftingRecipe[]) => void = () => {}
    vi.mocked(craftingService.listRecipes)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve
          })
      )
      .mockImplementationOnce(async () => [recipe({ name: 'Assault rifle' })])

    const wrapper = mountPanel()
    await wrapper.setProps({ itemType: 'outfit' })
    await flushPromises()

    resolveFirst([recipe({ name: 'Pipe pistol' })])
    await flushPromises()

    expect(wrapper.text()).toContain('Assault rifle')
    expect(wrapper.text()).not.toContain('Pipe pistol')
  })

  it('filters to craftable recipes when "Craftable now" is checked', async () => {
    vi.mocked(craftingService.listRecipes).mockResolvedValue([
      recipe({ name: 'Pipe pistol', has_junk: true }),
      recipe({ name: 'Assault rifle', can_craft: false, has_junk: false, missing_junk: 3 }),
    ])
    const wrapper = await mountLoaded()

    expect(wrapper.text()).toContain('Pipe pistol')
    expect(wrapper.text()).toContain('Assault rifle')

    await wrapper.get('input[type="checkbox"]').setValue(true)
    await flushPromises()

    expect(wrapper.text()).toContain('Pipe pistol')
    expect(wrapper.text()).not.toContain('Assault rifle')
    expect(wrapper.find('.recipe-icon-weapon').exists()).toBe(true)
  })

  it('marks a locked recipe: dashed state, hover hint, and disabled Start', async () => {
    vi.mocked(craftingService.listRecipes).mockResolvedValue([
      recipe({
        name: 'Laser pistol',
        rarity: 'legendary',
        unlocked: false,
        unlock_hint: 'Scrap a Power fist to learn it',
      }),
    ])
    const wrapper = await mountLoaded()

    const locked = wrapper.find('.locked-recipe')
    expect(locked.exists()).toBe(true)
    expect(locked.find('[title]').attributes('title')).toBe('Scrap a Power fist to learn it')
    expect(findButton(wrapper, 'Start').attributes('disabled')).toBeDefined()
  })

  it('explains a missing workshop even for a learned recipe with enough junk', async () => {
    const hint = 'Build the Theme workshop to craft themes'
    vi.mocked(craftingService.listRecipes).mockResolvedValue([
      recipe({
        item_type: 'theme',
        unlocked: true,
        has_junk: true,
        can_craft: false,
        unlock_hint: hint,
      }),
    ])
    const wrapper = await mountLoaded({ itemType: 'theme' })

    expect(wrapper.text()).toContain('0/1 craftable')
    expect(wrapper.find('.locked-recipe [title]').attributes('title')).toBe(hint)
    expect(findButton(wrapper, 'Craft').attributes('disabled')).toBeDefined()
  })

  it('reloads recipe estimates when the room crew changes', async () => {
    const wrapper = await mountLoaded({ crewKey: 'dweller-1' })
    expect(craftingService.listRecipes).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ crewKey: 'dweller-1,dweller-2' })
    await flushPromises()

    expect(craftingService.listRecipes).toHaveBeenCalledTimes(2)
  })

  it('offers a first craft for a theme and locks a crafted theme', async () => {
    vi.mocked(craftingService.listRecipes).mockResolvedValue([
      recipe({
        name: 'Party theme',
        item_type: 'theme',
        style: 'party',
        owned: true,
        can_craft: false,
      }),
      recipe({ name: 'Halloween theme', item_type: 'theme', style: 'halloween', owned: false }),
    ])
    const wrapper = await mountLoaded({ itemType: 'theme' })

    expect(wrapper.text()).toContain('Crafted')

    const party = wrapper.findAll('li').find((item) => item.text().includes('Party theme'))!
    expect(
      party
        .findAll('button')
        .find((button) => button.text().includes('Crafted'))!
        .attributes('disabled')
    ).toBeDefined()

    const halloween = wrapper.findAll('li').find((item) => item.text().includes('Halloween theme'))!
    expect(halloween.findAll('button').some((button) => button.text().includes('Craft'))).toBe(true)
  })
})
