import { afterEach, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { makeDweller } from '../../helpers/dwellerFixtures'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'

const draw = vi.hoisted(() => vi.fn())
vi.mock('@/modules/dwellers/models/vaultRenderer', () => ({ animateVaultActor: draw }))

const thumbnailUrl =
  '/static/dweller_thumbnails/variants/adult/FOS_Dw_Default_Human_Female_SkinTan_HairBrown.webp'
const resident = makeDweller({
  gender: 'female',
  first_name: 'Ada',
  last_name: 'Lee',
  rarity: 'common',
  thumbnail_url: thumbnailUrl,
  visual_attributes: {
    race: 'human',
    skin_tone: 'Tan',
    hair_style: 'Curly Hair',
    hair_color: 'brown',
    headgear: 'Combat Helmet',
    build: 'slim',
    makeup: 'dark',
    distinguishing_features: ['scar'],
  },
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  draw.mockReset()
})

function observePortraits() {
  const visible: Array<() => void> = []
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private cb: (entries: unknown[]) => void) {}
      observe(target: Element) {
        visible.push(() => this.cb([{ target, isIntersecting: true, time: 1 }]))
      }
      disconnect() {}
      unobserve() {}
    }
  )
  return () => visible.forEach((show) => show())
}

it('keeps the original artwork for named residents, children and custom portraits', async () => {
  const reveal = observePortraits()
  const wrappers = [
    {
      resident: { ...resident, first_name: 'Victoria', last_name: 'Watts', rarity: 'rare' },
      thumbnailUrl,
    },
    { resident: { ...resident, age_group: 'child' }, thumbnailUrl },
    { resident, thumbnailUrl: 'https://example.org/own.webp' },
  ].map((props) => mount(DwellerPortrait, { props: { alt: 'Resident', ...props } }))
  await flushPromises()
  reveal()
  await flushPromises()
  expect(draw).not.toHaveBeenCalled()
  for (const wrapper of wrappers) wrapper.unmount()
})

it('keeps the saved resting expression on a rendered resident still', async () => {
  const reveal = observePortraits()
  const stop = vi.fn()
  let state: (() => { expression?: string }) | undefined
  draw.mockImplementation(
    (
      _canvas: HTMLCanvasElement,
      _model: string,
      playback: () => { expression?: string },
      ready?: (visible: boolean) => void
    ) => {
      state = playback
      queueMicrotask(() => ready?.(true))
      return stop
    }
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,Zm9v')
  const wrapper = mount(DwellerPortrait, {
    props: {
      resident: {
        ...resident,
        visual_attributes: {
          ...resident.visual_attributes,
          expression: 'frustrated',
          skin_tone: 'Ebony',
        },
      },
      thumbnailUrl,
      alt: 'Ada',
    },
  })
  await flushPromises()
  reveal()
  await vi.waitFor(() => expect(draw).toHaveBeenCalledTimes(1))
  expect(draw.mock.calls[0]![9]).toMatchObject({
    expression: 'frustrated',
    skin_tone: 'Ebony',
  })
  expect(state?.().expression).toBe('angry')
  wrapper.unmount()
})

it('redraws a resident still when the saved expression changes', async () => {
  const reveal = observePortraits()
  const stop = vi.fn()
  draw.mockImplementation((_canvas, _model, _state, ready) => {
    queueMicrotask(() => ready(true))
    return stop
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,Zm9v')
  const wrapper = mount(DwellerPortrait, {
    props: {
      resident: {
        ...resident,
        visual_attributes: { ...resident.visual_attributes, hair_color: 'black' },
      },
      thumbnailUrl,
      alt: 'Ada',
    },
  })
  await flushPromises()
  reveal()
  await vi.waitFor(() => expect(draw).toHaveBeenCalledTimes(1))
  await wrapper.setProps({
    resident: {
      ...resident,
      visual_attributes: {
        ...resident.visual_attributes,
        hair_color: 'black',
        expression: 'smiling',
      },
    },
  })
  await vi.waitFor(() => expect(draw).toHaveBeenCalledTimes(2))
  expect(draw.mock.calls[1]![9]).toMatchObject({ expression: 'smiling' })
  wrapper.unmount()
})

it('keeps the fallback when the renderer is unavailable', async () => {
  const reveal = observePortraits()
  const wrapper = mount(DwellerPortrait, {
    props: { resident: { ...resident, outfit_name: 'Lab coat' }, thumbnailUrl, alt: 'Ada' },
  })
  await flushPromises()
  reveal()
  await vi.waitFor(() => expect(draw).toHaveBeenCalledTimes(1))
  expect(wrapper.get('img').attributes('src')).toContain(thumbnailUrl)
  wrapper.unmount()
})

it('draws a single shared still only when visible and refreshes on a style change', async () => {
  const reveal = observePortraits()
  const stop = vi.fn()
  draw.mockImplementation((_canvas, _model, _state, ready) => {
    queueMicrotask(() => ready(true))
    return stop
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,Zm9v')
  const wrapper = mount(DwellerPortrait, { props: { resident, thumbnailUrl, alt: 'Ada' } })
  await flushPromises()
  expect(draw).not.toHaveBeenCalled()
  reveal()
  await vi.waitFor(() => expect(wrapper.get('img').attributes('src')).toMatch(/^data:/))
  expect(draw.mock.calls[0]![1]).toBe('engineer-female')
  expect(draw.mock.calls[0]![9]).toMatchObject({
    headgear: 'Combat Helmet',
    build: 'slim',
    makeup: 'dark',
    distinguishing_features: ['scar'],
  })
  expect(stop).toHaveBeenCalledTimes(1)
  await wrapper.setProps({ resident: { ...resident, id: 'different' } })
  await flushPromises()
  expect(draw).toHaveBeenCalledTimes(1)
  await wrapper.setProps({
    resident: {
      ...resident,
      visual_attributes: { ...resident.visual_attributes, hair_style: 'Ponytail' },
    },
  })
  await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(2))
  await wrapper.setProps({
    resident: {
      ...resident,
      visual_attributes: { ...resident.visual_attributes, headgear: 'Cowboy Hat' },
    },
  })
  await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(3))
  await wrapper.setProps({
    thumbnailUrl: '/static/dweller_thumbnails/base/FOS_Dw_Default_Human_Female.webp',
  })
  await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(4))
  await wrapper.setProps({ thumbnailUrl: 'https://example.org/custom.png' })
  expect(wrapper.get('img').attributes('src')).toBe('https://example.org/custom.png')
  wrapper.unmount()
})
