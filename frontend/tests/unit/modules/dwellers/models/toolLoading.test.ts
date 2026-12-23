import { WebGLRenderer } from '@fallout/rigby2d'
import { ATLAS_IMAGES } from '@fallout/rigby2d/dwellers'
import { flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vite-plus/test'
import { animateVaultActor } from '@/modules/dwellers/models/vaultRenderer'

it('renders without tools, retries on later work and repaints a still pose after decode', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let frame: FrameRequestCallback
  vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) => {
    frame = tick
    return 1
  })
  // Exercise the real pose, atlas lookup and draw path with no GPU.
  const gl = new Proxy(
    { isContextLost: () => false, getExtension: () => null },
    {
      get: (target, key) => Reflect.get(target, key) ?? (() => true),
    }
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as WebGLRenderingContext)
  // oxlint-disable-next-line typescript/unbound-method -- the spy forwards the renderer via draw.call(this, ...)
  const draw = WebGLRenderer.prototype.drawSkeleton
  const tools: boolean[] = []
  vi.spyOn(WebGLRenderer.prototype, 'drawSkeleton').mockImplementation(function (
    this: WebGLRenderer,
    skeleton,
    pose,
    lookup
  ) {
    draw.call(this, skeleton, pose, (name) => {
      const entry = lookup(name)
      if (name === 'tool-salt_box') tools.push(Boolean(entry))
      return entry
    })
  })
  let pending = Promise.withResolvers<void>()
  const download = vi.fn(() => pending.promise)
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      decode() {
        return this.src === ATLAS_IMAGES['tools.webp'] ? download() : Promise.resolve()
      }
    }
  )
  const ready = vi.fn()
  const playback = { clip: 'idle', speed: 0 }
  const stop = animateVaultActor(document.createElement('canvas'), 'piper', () => playback, ready)
  onTestFinished(() => {
    stop?.()
    vi.advanceTimersByTime(3000)
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  await flushPromises()
  frame!(100)
  expect(ready).toHaveBeenCalledWith(true)
  expect(download).not.toHaveBeenCalled()
  playback.clip = 'workWater'
  frame!(200)
  expect(download).toHaveBeenCalledTimes(1)
  expect(tools).toEqual([false])
  pending.reject(new Error('offline'))
  await flushPromises()
  pending = Promise.withResolvers<void>()
  playback.clip = 'walk'
  frame!(300)
  expect(download).toHaveBeenCalledTimes(1)
  playback.clip = 'workWater'
  frame!(400)
  expect(download).toHaveBeenCalledTimes(2)
  pending.resolve()
  await flushPromises()
  frame!(500)
  expect(tools).toEqual([false, false, true])
  expect(ready).not.toHaveBeenCalledWith(false)
})
