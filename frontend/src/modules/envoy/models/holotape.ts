// Fixed wire format shared with HolotapeAudio. Only the processed samples leave the device.
export const RATE = 12000
export const MAX_SECONDS = 15

export async function decodeRecording(blob: Blob) {
  const decoder = new OfflineAudioContext(1, 1, RATE)
  const audio = await decoder.decodeAudioData(await blob.arrayBuffer())
  if (audio.length < RATE / 4)
    throw new Error('Recording too short. Hold the line for a moment longer.')
  return audio.getChannelData(0).slice(0, RATE * MAX_SECONDS)
}

/** Radio bandwidth, tape-speed wobble, soft clipping and a quiet noise floor. */
export function distort(samples: Float32Array, worn: boolean) {
  let low = 0
  let bass = 0
  let binary = ''
  const length = Math.min(samples.length, RATE * MAX_SECONDS)
  for (let i = 0; i < length; i++) {
    const phase = (2 * Math.PI * i) / RATE
    const flutter = Math.sin(phase * 1.7) * 12 + Math.sin(phase * 9) * 2
    const position = Math.min(length - 1, Math.max(0, i + flutter * (worn ? 3 : 0.6)))
    const j = Math.floor(position)
    const x = samples[j]!
    const input = x + ((samples[j + 1] ?? x) - x) * (position - j)
    bass += 0.115 * (input - bass)
    low += (worn ? 0.49 : 0.73) * (input - bass - low)
    const hiss = (Math.random() - 0.5) * (worn ? 0.035 : 0.008)
    const signal = Math.tanh(low * (worn ? 6 : 2.4)) * 0.82 + hiss
    const fade = Math.min(1, i / 120, (length - i - 1) / 120)
    binary += String.fromCharCode(Math.round(128 + 127 * signal * fade))
  }
  return btoa(binary)
}
