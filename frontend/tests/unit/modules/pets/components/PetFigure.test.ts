import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import PetFigure from '@/modules/pets/components/PetFigure.vue'
import { vaultPet } from '@/modules/pets/models/pet'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const animateVaultActor = vi.hoisted(() => vi.fn())
vi.mock('@/modules/dwellers/models/vaultRenderer', () => ({ animateVaultActor }))

class VisibleObserver {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    this.callback(
      [{ isIntersecting: true, time: 0, target } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver
    )
  }
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
  root = null
  rootMargin = ''
  thresholds = []
}

const stop = vi.fn()
const husky = { name: 'Husky', image_url: '/static/pet_images/FOS Husky.png' }

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', VisibleObserver)
  animateVaultActor.mockReset()
  animateVaultActor.mockImplementation(() => {
    stop.mockReset()
    return stop
  })
  stop.mockReset()
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.removeItem('visual-effects:living-vault-choice')
})

async function settle() {
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()
}

describe('PetFigure', () => {
  it('drives the pet rig with the requested clip and keeps the catalog image until ready', async () => {
    const wrapper = mount(PetFigure, { props: { pet: husky, clip: 'Idle01' } })
    await settle()

    expect(animateVaultActor).toHaveBeenCalledTimes(1)
    const [, model, state, ready] = animateVaultActor.mock.calls[0]!
    expect(model).toEqual(vaultPet(husky))
    expect(state().clip).toBe('Idle01')
    expect(wrapper.find('img').attributes('src')).toContain('FOS Husky.png')

    ready(true)
    await nextTick()
    expect(wrapper.find('img').exists()).toBe(false)
    const canvas = wrapper.find('canvas[data-pet="dog"]')
    expect(canvas.exists()).toBe(true)
    expect(canvas.attributes('aria-label')).toBe('Husky')

    wrapper.unmount()
    expect(stop).toHaveBeenCalled()
  })

  it('keeps the static catalog image when Living Vault is off', async () => {
    localStorage.setItem('visual-effects:living-vault-choice', 'false')
    const wrapper = mount(PetFigure, { props: { pet: husky } })
    await settle()

    expect(animateVaultActor).not.toHaveBeenCalled()
    expect(wrapper.find('img').attributes('src')).toContain('FOS Husky.png')
    expect(wrapper.find('canvas').attributes('aria-hidden')).toBe('true')
    wrapper.unmount()
  })

  it('falls back to the paw icon when a pet has no rig or image', async () => {
    const wrapper = mount(PetFigure, { props: { pet: { name: 'Mystery', image_url: null } } })
    await settle()

    expect(animateVaultActor).not.toHaveBeenCalled()
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.find('[data-icon="lucide:paw-print"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
