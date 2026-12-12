import { expect, it } from 'vitest'
import { distort, MAX_SECONDS, RATE } from '@/modules/envoy/models/holotape'

it('limits both presets to 15 seconds of unsigned mono audio with silent edges', () => {
  const voice = Float32Array.from(
    { length: RATE * (MAX_SECONDS + 1) },
    (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE)
  )
  const radio = atob(distort(voice, false))
  const worn = atob(distort(voice, true))
  for (const audio of [radio, worn]) {
    expect(audio.length).toBe(180000)
    expect(audio.charCodeAt(0)).toBe(128)
    expect(audio.charCodeAt(audio.length - 1)).toBe(128)
  }
  // Tape flutter changes pitch by more than the low-level hiss alone.
  expect(
    Array.from(radio.slice(0, RATE)).some(
      (sample, i) => Math.abs(sample.charCodeAt(0) - worn.charCodeAt(i)) > 50
    )
  ).toBe(true)
})
