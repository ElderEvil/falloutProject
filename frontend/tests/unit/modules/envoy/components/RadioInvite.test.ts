import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import RadioInvite from '@/modules/envoy/components/RadioInvite.vue'
import type { EnvoySignal } from '@/modules/envoy/models/envoy'

const api = vi.hoisted(() => ({ invite: vi.fn(), find: vi.fn() }))

vi.mock('@/modules/envoy/services/envoyService', () => ({ envoyService: api }))

const stranger = { vault_id: 'vault-2', number: 12, owner_username: 'ada' }

function signal(overrides: Partial<EnvoySignal> = {}): EnvoySignal {
  return {
    vault_id: 'vault-2',
    number: 12,
    owner_username: 'ada',
    status: 'UNMET',
    standing: 0,
    distance: 1,
    can_hail: false,
    incoming_hail: false,
    trade_locked: false,
    upkeep_per_day: 0,
    fatigue_reached: false,
    ...overrides,
  }
}

const mountInvite = (signals: EnvoySignal[] = []) =>
  mount(RadioInvite, { props: { vaultId: 'vault-1', signals } })

function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

async function submitCode(wrapper: VueWrapper, entry: string) {
  await button(wrapper, 'Enter code').trigger('click')
  await wrapper.find('input').setValue(entry)
  await wrapper.find('form').trigger('submit')
  await flushPromises()
}

describe('RadioInvite', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('normalises a pasted code before asking the relay', async () => {
    api.find.mockResolvedValue(stranger)

    await submitCode(mountInvite(), ' a01b-bc32 0faa ')

    expect(api.find).toHaveBeenCalledWith('vault-1', 'A01BBC320FAA')
  })

  it('rejects a code of the wrong length without asking the relay', async () => {
    const wrapper = mountInvite()

    await submitCode(wrapper, 'ABC-123')

    expect(api.find).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Enter the 12 characters')
    expect(wrapper.find('form').exists()).toBe(true)
  })

  it('hails a stranger but opens the row of a vault it already knows', async () => {
    api.find.mockResolvedValue(stranger)

    const unmet = mountInvite([signal({ status: 'UNMET' })])
    await submitCode(unmet, 'A01BBC320FAA')
    expect(unmet.emitted('hail')).toEqual([[{ ...stranger, code: 'A01BBC320FAA' }]])
    expect(unmet.emitted('select')).toBeUndefined()

    // A waiting hail and a line already open are both the roster's business, not a new hail.
    for (const known of [signal({ status: 'CONTACT' }), signal({ incoming_hail: true })]) {
      const met = mountInvite([known])
      await submitCode(met, 'A01BBC320FAA')
      expect(met.emitted('select')).toEqual([[12]])
      expect(met.emitted('hail')).toBeUndefined()
    }
  })

  it('reports a failed lookup and keeps the code on screen', async () => {
    api.find.mockRejectedValue(new Error('Invalid or expired radio code.'))
    const wrapper = mountInvite()

    await submitCode(wrapper, 'FFFFFFFFFFFF')

    expect(wrapper.text()).toContain('Invalid or expired radio code.')
    expect(wrapper.emitted('hail')).toBeUndefined()
  })

  it('drops the shared code and says so once its ten minutes are up', async () => {
    vi.useFakeTimers()
    api.invite.mockResolvedValue({ code: 'ABCDEF012345' })
    const wrapper = mountInvite()

    await button(wrapper, 'My radio code').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('ABCD EF01 2345')

    vi.advanceTimersByTime(600_000)
    await flushPromises()

    expect(wrapper.text()).not.toContain('ABCD EF01 2345')
    expect(wrapper.text()).toContain('Your code expired')
  })
})
