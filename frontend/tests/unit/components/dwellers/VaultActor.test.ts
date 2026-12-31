import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { defineComponent, nextTick, provide, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { travelRenderers, vaultMotion } from '@/modules/dwellers/composables/useDwellerTravel'
import { audioManager } from '@/core/audio/audioManager'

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
})

function mountActor(
  options: {
    provideMotion?: boolean
    model?: string
    clip?: string
    pregnant?: boolean
    robotTools?: { left: boolean; saw: boolean }
    soundCues?: boolean
  } = {}
) {
  const Host = defineComponent({
    components: { VaultActor },
    setup() {
      if (options.provideMotion) {
        provide(vaultMotion, {
          enabled: ref(true),
          paused: ref(false),
          speed: ref(1),
        })
      }
      return {
        model: options.model ?? 'piper',
        clip: options.clip,
        pregnant: options.pregnant ?? false,
        robotTools: options.robotTools,
        soundCues: options.soundCues,
      }
    },
    template:
      '<VaultActor :model="model" :clip="clip" :pregnant="pregnant" :robot-tools="robotTools" :sound-cues="soundCues" label="Piper"><span data-fallback>Portrait</span></VaultActor>',
  })
  return mount(Host, { attachTo: document.body })
}

async function settle() {
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()
}

describe('VaultActor', () => {
  it('reuses the live wander timeline until CSS cancels it', async () => {
    const wrapper = mountActor({ provideMotion: true })
    await settle()
    const canvas = wrapper.get('canvas').element
    const wander = { animationName: 'dweller-wander-test', playState: 'running' }
    const lookup = vi.fn(() => [wander])
    Object.defineProperty(canvas.parentElement!, 'getAnimations', {
      value: lookup,
      configurable: true,
    })
    const state = animateVaultActor.mock.lastCall![2]
    state()
    canvas.dataset.clip = 'idle'
    wander.playState = 'paused'
    expect(state().speed).toBe(0)
    expect(lookup).toHaveBeenCalledTimes(1)
    wander.playState = 'idle'
    lookup.mockReturnValue([])
    state()
    expect(lookup).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('passes Snip Snip tool toggles to the renderer', async () => {
    const wrapper = mountActor({ model: 'Snip Snip', robotTools: { left: false, saw: true } })
    await settle()
    expect(animateVaultActor).toHaveBeenCalled()
    expect(animateVaultActor.mock.lastCall![10]).toEqual({ left: false, saw: true })
    wrapper.unmount()
  })

  it('plays authored work cues only when sound cues are enabled', async () => {
    const play = vi.spyOn(audioManager, 'play').mockImplementation(() => {})
    const event = {
      function: 'PlayAudioEvent',
      time: 0,
      type: 'AudioEvent',
      objectRef: 'AudioObjectEvent_AN_DwellerComputer',
      stringParam: null,
      floatParam: 0,
      intParam: 0,
    }
    const wrapper = mountActor({ clip: 'workComputer', soundCues: true })
    await settle()
    const onCue = animateVaultActor.mock.lastCall![11]
    onCue({ clip: 'workComputer', event })
    expect(play).toHaveBeenCalledWith('workComputer', 'sfx')
    wrapper.unmount()

    play.mockClear()
    const quiet = mountActor({ clip: 'workComputer' })
    await settle()
    animateVaultActor.mock.lastCall![11]({ clip: 'workComputer', event })
    expect(play).not.toHaveBeenCalled()
    quiet.unmount()
    play.mockRestore()
  })

  it('stops the work cues it started when the room closes', async () => {
    const play = vi.spyOn(audioManager, 'play').mockImplementation(() => {})
    const stop = vi.spyOn(audioManager, 'stop').mockImplementation(() => {})
    const wrapper = mountActor({ clip: 'workComputer', soundCues: true })
    await settle()
    animateVaultActor.mock.lastCall![11]({
      clip: 'workComputer',
      event: { objectRef: 'AudioObjectEvent_AN_DwellerComputer' },
    })
    expect(stop).not.toHaveBeenCalled()
    wrapper.unmount()
    expect(stop).toHaveBeenCalledExactlyOnceWith('workComputer')
    play.mockRestore()
    stop.mockRestore()
  })

  it('keeps the static fallback and does not load a rig when Living Vault is off', async () => {
    localStorage.setItem('visual-effects:living-vault-choice', 'false')
    const wrapper = mountActor()
    await settle()

    expect(animateVaultActor).not.toHaveBeenCalled()
    expect(wrapper.find('[data-fallback]').exists()).toBe(true)
    expect(wrapper.find('canvas[data-body]').attributes('data-clip')).toBeUndefined()
    wrapper.unmount()
  })

  it('lets the lab motion provider override the stored preference', async () => {
    localStorage.setItem('visual-effects:living-vault-choice', 'false')
    const wrapper = mountActor({ provideMotion: true })
    await settle()

    expect(animateVaultActor).toHaveBeenCalledTimes(1)
    const [canvas, model, , ready] = animateVaultActor.mock.calls[0]!
    expect(canvas).toBeInstanceOf(HTMLCanvasElement)
    expect(model).toBe('piper')
    ready(true)
    await nextTick()
    expect(wrapper.find('[data-fallback]').exists()).toBe(false)
    wrapper.unmount()
    expect(stop).toHaveBeenCalled()
  })

  it('can start travel from a room that never entered the viewport', async () => {
    vi.stubGlobal(
      'IntersectionObserver',
      class extends VisibleObserver {
        observe() {}
      }
    )
    const wrapper = mountActor({ provideMotion: true })
    await settle()
    expect(animateVaultActor).not.toHaveBeenCalled()
    const source = wrapper.get('canvas').element as HTMLCanvasElement
    const render = travelRenderers.get(source)!
    wrapper.unmount()
    const dispose = render(document.createElement('canvas'), {
      stride: 1,
      running: false,
      evict: true,
    })
    await settle()
    expect(animateVaultActor.mock.lastCall![2]().clip).toBe('walkEvict')
    dispose?.()
  })

  it('uses the evict walk and a sad face for a departing travel copy', async () => {
    const wrapper = mountActor({ provideMotion: true, clip: 'idle' })
    await settle()
    const canvas = wrapper.get('canvas').element as HTMLCanvasElement
    const render = travelRenderers.get(canvas)!
    render(document.createElement('canvas'), { stride: 1, running: false, evict: true })
    await settle()
    const playback = animateVaultActor.mock.lastCall![2]()
    expect(playback.clip).toBe('walkEvict')
    expect(playback.expression).toBe('sad')
    wrapper.unmount()
  })

  it('does not start a renderer after the travel copy was discarded', async () => {
    const wrapper = mountActor({ provideMotion: true })
    await settle()
    const render = travelRenderers.get(wrapper.get('canvas').element as HTMLCanvasElement)!
    const dispose = render(document.createElement('canvas'), { stride: 1, running: false })
    dispose?.()
    await settle()
    expect(animateVaultActor).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('passes pregnancy state through to the renderer', async () => {
    localStorage.setItem('visual-effects:living-vault-choice', 'false')
    const wrapper = mountActor({ provideMotion: true, model: 'piper', pregnant: true })
    await settle()

    expect(animateVaultActor).toHaveBeenCalledTimes(1)
    expect(animateVaultActor.mock.calls[0]![7]).toBe(true)
    wrapper.unmount()
  })

  it('drives a rigged creature and keeps the static fallback until the stage is ready', async () => {
    localStorage.setItem('visual-effects:living-vault-choice', 'false')
    const wrapper = mountActor({
      provideMotion: true,
      model: 'feral-ghoul',
      clip: 'attack',
    })
    await settle()

    expect(animateVaultActor).toHaveBeenCalledTimes(1)
    const [, model, state, ready] = animateVaultActor.mock.calls[0]!
    expect(model).toBe('feral-ghoul')
    expect(state().clip).toBe('attack')
    expect(wrapper.find('[data-fallback]').exists()).toBe(true)
    expect(wrapper.find('canvas[data-creature="feral-ghoul"]').attributes('aria-hidden')).toBe(
      'true'
    )
    ready(true)
    await nextTick()
    expect(wrapper.find('[data-fallback]').exists()).toBe(false)
    expect(
      wrapper.find('canvas[data-creature="feral-ghoul"]').attributes('aria-hidden')
    ).toBeUndefined()
    wrapper.unmount()
  })

  it('leaves generated creatures on the static fallback when they have no rig', async () => {
    localStorage.setItem('visual-effects:living-vault-choice', 'false')
    const wrapper = mountActor({ provideMotion: true, model: 'yao-guai' })
    await settle()

    expect(wrapper.find('[data-fallback]').exists()).toBe(true)
    expect(wrapper.find('canvas[data-creature]').exists()).toBe(false)
    wrapper.unmount()
  })
})

it('passes persisted headgear updates to the renderer', async () => {
  const wrapper = mount(VaultActor, {
    attachTo: document.body,
    props: { model: 'piper', appearance: { headgear: 'Combat Helmet' } },
    slots: { default: 'Portrait' },
    global: {
      provide: { [vaultMotion]: { enabled: ref(true), paused: ref(false), speed: ref(1) } },
    },
  })
  await settle()
  expect(animateVaultActor.mock.calls[0]![9]).toMatchObject({ headgear: 'Combat Helmet' })
  await wrapper.setProps({ appearance: { headgear: 'Cowboy Hat' } })
  await settle()
  expect(animateVaultActor).toHaveBeenCalledTimes(2)
  expect(animateVaultActor.mock.calls[1]![9]).toMatchObject({ headgear: 'Cowboy Hat' })
  wrapper.unmount()
})

it('passes persisted build, makeup and distinguishing features and redraws on changes', async () => {
  const wrapper = mount(VaultActor, {
    attachTo: document.body,
    props: {
      model: 'piper',
      appearance: { build: 'slim', makeup: 'dark', distinguishing_features: ['scar'] },
    },
    slots: { default: 'Portrait' },
    global: {
      provide: { [vaultMotion]: { enabled: ref(true), paused: ref(false), speed: ref(1) } },
    },
  })
  await settle()
  expect(animateVaultActor.mock.calls[0]![9]).toMatchObject({
    build: 'slim',
    makeup: 'dark',
    distinguishing_features: ['scar'],
  })
  await wrapper.setProps({
    appearance: { build: 'stocky', makeup: 'glitter', distinguishing_features: ['scar', 'tattoo'] },
  })
  await settle()
  expect(animateVaultActor).toHaveBeenCalledTimes(2)
  expect(animateVaultActor.mock.calls[1]![9]).toMatchObject({
    build: 'stocky',
    makeup: 'glitter',
    distinguishing_features: ['scar', 'tattoo'],
  })
  wrapper.unmount()
})

it('passes persisted expression updates to the renderer state', async () => {
  const wrapper = mount(VaultActor, {
    attachTo: document.body,
    props: { model: 'piper', appearance: { expression: 'angry' } },
    slots: { default: 'Portrait' },
    global: {
      provide: { [vaultMotion]: { enabled: ref(true), paused: ref(false), speed: ref(1) } },
    },
  })
  await settle()
  Object.defineProperty(wrapper.get('canvas').element.parentElement!, 'getAnimations', {
    value: () => [],
    configurable: true,
  })
  expect(animateVaultActor.mock.calls[0]![9]).toMatchObject({ expression: 'angry' })
  expect(animateVaultActor.mock.calls[0]![2]().expression).toBe('normal')
  await wrapper.setProps({ appearance: { expression: 'smiling' } })
  await settle()
  Object.defineProperty(wrapper.get('canvas').element.parentElement!, 'getAnimations', {
    value: () => [],
    configurable: true,
  })
  expect(animateVaultActor).toHaveBeenCalledTimes(2)
  expect(animateVaultActor.mock.calls[1]![2]().expression).toBe('smile')
  wrapper.unmount()
})

it('redraws when a dweller already on screen changes skin tone', async () => {
  const wrapper = mount(VaultActor, {
    attachTo: document.body,
    props: { model: 'ghoul-male-sane', appearance: { skin_tone: 'Ashen' } },
    slots: { default: 'Portrait' },
    global: {
      provide: { [vaultMotion]: { enabled: ref(true), paused: ref(false), speed: ref(1) } },
    },
  })
  await settle()
  expect(animateVaultActor.mock.calls[0]![9]).toMatchObject({ skin_tone: 'Ashen' })
  await wrapper.setProps({ appearance: { skin_tone: 'Glowing' } })
  await settle()
  expect(animateVaultActor).toHaveBeenCalledTimes(2)
  expect(animateVaultActor.mock.calls[1]![9]).toMatchObject({ skin_tone: 'Glowing' })
  wrapper.unmount()
})

it('keeps the last visible frame while the same actor equips a weapon', async () => {
  const wrapper = mount(VaultActor, {
    attachTo: document.body,
    props: { model: 'piper' },
    slots: { default: 'Portrait' },
    global: {
      provide: { [vaultMotion]: { enabled: ref(true), paused: ref(false), speed: ref(1) } },
    },
  })
  await settle()
  animateVaultActor.mock.calls[0]![3](true)
  await wrapper.setProps({ weapon: 'laserPistol' })
  await settle()
  expect(wrapper.text()).not.toContain('Portrait')
  await wrapper.setProps({ model: 'amata' })
  await settle()
  expect(wrapper.text()).toContain('Portrait')
  wrapper.unmount()
})

it('plays draw and sheathe beats when the equipped weapon changes', async () => {
  const wrapper = mount(VaultActor, {
    attachTo: document.body,
    props: { model: 'piper' },
    slots: { default: 'Portrait' },
    global: {
      provide: { [vaultMotion]: { enabled: ref(true), paused: ref(false), speed: ref(1) } },
    },
  })
  await settle()
  Object.defineProperty(wrapper.element, 'getAnimations', {
    value: () => [],
    configurable: true,
  })
  vi.useFakeTimers()
  try {
    expect(animateVaultActor.mock.lastCall![2]().clip).toBe('idle')

    await wrapper.setProps({ weapon: 'laserPistol' })
    await Promise.resolve()
    await nextTick()
    expect(animateVaultActor.mock.lastCall![2]().clip).toBe('incidentUnsheathe')

    await vi.advanceTimersByTimeAsync(1200)
    await nextTick()
    expect(animateVaultActor.mock.lastCall![2]().clip).toBe('idle')

    await wrapper.setProps({ weapon: undefined })
    await Promise.resolve()
    await nextTick()
    expect(animateVaultActor.mock.lastCall![2]().clip).toBe('incidentSheathe')
    expect(animateVaultActor.mock.lastCall![4]).toBe('laserPistol')

    await vi.advanceTimersByTimeAsync(900)
    await Promise.resolve()
    await nextTick()
    expect(animateVaultActor.mock.lastCall![2]().clip).toBe('idle')
    expect(animateVaultActor.mock.lastCall![4]).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
  wrapper.unmount()
})
