import { onScopeDispose, reactive } from 'vue'
import { useToast } from '@/core/composables/useToast'
import { chatApi } from '../api/chat'

// Keep only a small amplitude envelope for each played clip.
export function voicePeaks(samples: Float32Array) {
  const bars = Array<number>(48).fill(0)
  for (let i = 0; i < samples.length; i++) {
    const bar = Math.floor((i * bars.length) / samples.length)
    bars[bar] = Math.max(bars[bar], Math.abs(samples[i]))
  }
  const peak = Math.max(0.001, ...bars)
  return bars.map((value) => Math.max(2, Math.round((value / peak) * 30)))
}

export function useChatAudio() {
  const toast = useToast()
  const state = reactive({
    url: '',
    playing: false,
    position: 0,
    loading: false,
    clips: new Map<string, { duration: number; bars?: number[] }>(),
  })
  let audio: HTMLAudioElement | undefined
  let request: AbortController | undefined
  let objectUrl: string | undefined
  let disposed = false

  function stopAudio() {
    request?.abort()
    audio?.pause()
    audio = undefined
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = undefined
    Object.assign(state, { url: '', playing: false, position: 0, loading: false })
  }
  onScopeDispose(() => {
    disposed = true
    stopAudio()
  })

  async function decode(url: string, blob: Blob) {
    if (!window.OfflineAudioContext || state.clips.get(url)?.bars) return
    try {
      const context = new OfflineAudioContext(1, 1, 16000)
      const buffer = await context.decodeAudioData(await blob.arrayBuffer())
      if (!disposed)
        state.clips.set(url, {
          duration: buffer.duration,
          bars: voicePeaks(buffer.getChannelData(0)),
        })
    } catch {
      // Some playable media formats are unsupported by Web Audio. Keep the seek bar.
    }
  }

  async function playAudio(url: string) {
    if (disposed) return
    if (state.url !== url) {
      stopAudio()
      state.url = url
      state.loading = true
      const controller = new AbortController()
      request = controller
      const blob = await chatApi.voiceBlob(url, controller.signal)
      if (controller.signal.aborted) return
      if (blob) {
        objectUrl = URL.createObjectURL(blob)
        void decode(url, blob)
      }
      // Media elements can play cross-origin recordings that disallow reading bytes.
      const clip = new Audio(objectUrl ?? url)
      audio = clip
      clip.ondurationchange = () => {
        if (audio === clip && Number.isFinite(clip.duration) && !state.clips.get(url)?.bars)
          state.clips.set(url, { duration: clip.duration })
      }
      clip.ontimeupdate = () => {
        if (audio === clip) state.position = clip.currentTime
      }
      clip.onpause = () => {
        if (audio === clip) state.playing = false
      }
      clip.onended = () => {
        if (audio === clip) stopAudio()
      }
    }
    const current = audio
    if (!current) return
    if (state.playing) {
      current.pause()
      state.playing = false
      return
    }
    state.playing = true
    try {
      await current.play()
      if (audio === current) state.loading = false
    } catch {
      if (audio !== current || !state.playing) return
      stopAudio()
      toast.error('Unable to play audio')
    }
  }

  function seek(seconds: number) {
    if (audio) state.position = audio.currentTime = seconds
  }

  return { state, playAudio, stopAudio, seek }
}
