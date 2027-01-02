import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { effectScope, nextTick, type EffectScope } from 'vue'
import { useAwayPause } from '@/core/composables/useAwayPause'

let scope: EffectScope

const start = () => scope.run(() => useAwayPause())!
const wait = async (seconds: number) => {
  await vi.advanceTimersByTimeAsync(seconds * 1000)
  await nextTick()
}
const send = async (type: string) => {
  window.dispatchEvent(new Event(type))
  await nextTick()
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  scope = effectScope()
})

afterEach(() => {
  scope.stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('pauses half a minute after the window loses focus and resumes on return', async () => {
  const { away } = start()
  await wait(60)
  expect(away.value).toBe(false)

  await send('blur')
  await wait(29)
  expect(away.value).toBe(false)
  await wait(1)
  expect(away.value).toBe(true)

  await send('focus')
  expect(away.value).toBe(false)
})

it('stays awake for a quick switch to another window', async () => {
  const { away } = start()
  await send('blur')
  await wait(20)
  await send('focus')
  await wait(60)
  expect(away.value).toBe(false)
})

it('counts input in an unfocused window as being there', async () => {
  const { away } = start()
  await send('blur')
  await wait(20)
  await send('pointermove')
  await wait(20)
  expect(away.value).toBe(false)
  await wait(10)
  expect(away.value).toBe(true)
  await send('pointermove')
  expect(away.value).toBe(false)
})

it('never pauses when the player turned it off', async () => {
  const { away, pauseWhenAway } = start()
  await send('blur')
  await wait(30)
  pauseWhenAway.value = false
  await nextTick()
  expect(away.value).toBe(false)
  await wait(60)
  expect(away.value).toBe(false)
})
