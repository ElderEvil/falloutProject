import { effectScope } from 'vue'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { useChatAudio, voicePeaks } from '@/modules/chat/composables/useChatAudio'

afterEach(() => vi.unstubAllGlobals())

it('keeps silent sections and normalizes negative peaks', () => {
  const samples = new Float32Array(96)
  samples[1] = -0.5
  samples[95] = 0.25
  expect(voicePeaks(samples)).toEqual([30, ...Array(46).fill(2), 15])
})

it('falls back to native playback, pauses, seeks and ignores a superseded clip', async () => {
  const clips: HTMLAudioElement[] = []
  const play = vi.fn().mockResolvedValue(undefined)
  const pause = vi.fn()
  vi.stubGlobal('OfflineAudioContext', vi.fn())
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('CORS')))
  vi.stubGlobal('Audio', function (url: string) {
    const clip = document.createElement('audio')
    clip.src = url
    clip.play = play
    clip.pause = pause
    clips.push(clip)
    return clip
  })
  const scope = effectScope()
  const player = scope.run(useChatAudio)!
  await player.playAudio('/one.webm')
  expect(clips[0].src).toMatch(/one.webm$/)
  await player.playAudio('/one.webm')
  expect(player.state.playing).toBe(false)
  player.seek(2)
  await player.playAudio('/one.webm')
  expect(clips[0].currentTime).toBe(2)
  expect(play).toHaveBeenCalledTimes(2)
  await player.playAudio('/two.mp3')
  expect(pause).toHaveBeenCalledTimes(2)
  clips[0].dispatchEvent(new Event('ended'))
  expect(player.state.url).toBe('/two.mp3')
  scope.stop()
  expect(pause).toHaveBeenCalledTimes(3)
})

it('cancels a pending audio request when chat closes', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('clip'))
  const play = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('Audio', function () {
    return { play, pause: vi.fn() }
  })
  vi.stubGlobal('OfflineAudioContext', vi.fn())
  vi.stubGlobal('fetch', fetch)
  const scope = effectScope()
  const player = scope.run(useChatAudio)!
  const pending = player.playAudio('/clip')
  expect(play).toHaveBeenCalledTimes(1)
  scope.stop()
  await pending
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
  expect(player.state.url).toBe('')
})
