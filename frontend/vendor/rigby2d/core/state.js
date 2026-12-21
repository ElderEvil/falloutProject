// SPDX-License-Identifier: MIT OR Apache-2.0
// Playback: tracks of animations layered on top of each other, crossfades, queued animations and
// event firing.
//
// Track 0 is the base layer; higher tracks are applied over it and only change what their
// animations key (for example an upper-body "shoot" over a "walk"). Each track plays one entry
// at a time, crossfading from the previous one, and can have more entries queued.

/**
 * A playing animation on a track. `alpha` scales the track's influence (layers), `timeScale`
 * its speed. `delay` (queued entries) is seconds after the previous entry started, or null to
 * start when the previous one ends.
 */
class TrackEntry {
  constructor(track, animation, name, looping, mix, delay) {
    this.track = track
    this.animation = animation
    this.name = name
    this.looping = looping
    this.mixDuration = mix
    this.mixTime = 0
    this.delay = delay
    this.time = 0
    /** Time before the last update, for event firing (negative so time-0 events fire). */
    this.lastTime = -1
    /** True until the first update, so events at time 0 fire once. */
    this.fresh = true
    this.alpha = 1
    this.timeScale = 1
    /** The entry being faded out. */
    this.previous = null
    this.queue = []
  }

  /** Mix progress in [0, 1]: how much this entry has replaced the previous one. */
  mix() {
    return this.mixDuration > 0 ? Math.min(1, this.mixTime / this.mixDuration) : 1
  }
}

/** Plays animations on a skeleton: tracks, crossfades, queues and events. */
export class AnimationState {
  constructor() {
    /** Track entries by track index (holes are empty tracks). */
    this.tracks = []
    /** Playback speed multiplier for every track. */
    this.speed = 1
    this.listeners = []
    /** Seconds since the last `apply`, simulated by physics constraints then. */
    this.physicsDelta = 0
  }

  /**
   * Listens for playback callbacks. A listener may have any of: `start(entry)`, `end(entry)`
   * (replaced or cleared), `complete(entry)` (reached its end; every loop for looping entries)
   * and `event(entry, event)` where event is { name, time, int, float, string, audio, volume,
   * balance }. Returns a function that removes the listener.
   */
  addListener(listener) {
    this.listeners.push(listener)
    return () => {
      const i = this.listeners.indexOf(listener)
      if (i >= 0) this.listeners.splice(i, 1)
    }
  }

  notify(kind, entry, event) {
    for (const l of this.listeners) l[kind]?.(entry, event)
  }

  /** Base track: starts `name`, crossfading over `mix` seconds. Returns false if not found. */
  play(sk, name, looping, mix = 0) {
    return this.setAnimation(sk, 0, name, looping, mix) !== null
  }

  /**
   * Starts `name` on `track` now, crossfading from what it played over `mix` seconds and
   * dropping anything queued. Returns the entry, or null if no animation has that name.
   */
  setAnimation(sk, track, name, looping, mix = 0) {
    const animation = sk.animations.findIndex((a) => a.name === name)
    if (animation < 0) return null
    const entry = new TrackEntry(track, animation, name, looping, mix, null)
    const current = this.tracks[track]
    if (current) {
      for (const q of current.queue) this.notify('end', q)
      current.queue = []
      this.replace(current, entry)
    } else {
      this.tracks[track] = entry
      this.notify('start', entry)
    }
    return entry
  }

  /**
   * Queues `name` on `track` after the current entry (or the last queued one): when it ends,
   * or `delay` seconds after it starts. Starts right away on an empty track.
   */
  addAnimation(sk, track, name, looping, mix = 0, delay = null) {
    const current = this.tracks[track]
    if (!current) return this.setAnimation(sk, track, name, looping, mix)
    const animation = sk.animations.findIndex((a) => a.name === name)
    if (animation < 0) return null
    const entry = new TrackEntry(track, animation, name, looping, mix, delay)
    current.queue.push(entry)
    return entry
  }

  /** Stops a track (its animation stops affecting the pose). */
  clearTrack(track) {
    const current = this.tracks[track]
    if (!current) return
    for (const e of [...previousEntries(current), current, ...current.queue])
      if (e) this.notify('end', e)
    this.tracks[track] = undefined
  }

  stop() {
    this.tracks.forEach((_, i) => this.clearTrack(i))
    this.tracks = []
  }

  /** The base track's entry (kept for simple use: `state.current.time`). */
  get current() {
    return this.tracks[0] ?? null
  }

  currentTime() {
    return this.current ? this.current.time : null
  }

  replace(from, to) {
    // Keep the whole fading chain when interrupting a fade so the displayed blend stays continuous.
    if (to.mixDuration > 0) {
      to.previous = from
    } else {
      to.previous = null
      for (const e of [from, ...previousEntries(from)]) this.notify('end', e)
    }
    this.tracks[to.track] = to
    this.notify('start', to)
  }

  /** Advances time by `dt` seconds, starting queued entries and firing events. */
  update(sk, dt) {
    // Older signature: update(dt).
    if (typeof sk === 'number') [sk, dt] = [null, sk]
    dt *= this.speed
    this.physicsDelta += dt
    for (const initial of [...this.tracks]) {
      if (!initial) continue
      let entry = initial
      let remaining = dt
      while (true) {
        const next = sk ? entry.queue[0] : null
        if (!next) {
          this.advance(sk, entry, remaining)
          break
        }
        const anim = sk.animations[entry.animation]
        const start = next.delay ?? Math.max(0, (anim?.duration ?? 0) - next.mixDuration)
        let until
        if (entry.time >= start) until = 0
        else if (entry.timeScale > 0) until = (start - entry.time) / entry.timeScale
        else {
          this.advance(sk, entry, remaining)
          break
        }
        if (remaining < until) {
          this.advance(sk, entry, remaining)
          break
        }
        this.advance(sk, entry, until)
        remaining -= until
        const carry = Math.max(0, entry.time - start)
        entry.queue.shift()
        next.queue = entry.queue
        entry.queue = []
        next.time = carry
        next.mixTime = carry
        next.lastTime = -1
        next.fresh = true
        this.replace(entry, next)
        entry = next
      }
    }
  }

  advance(sk, entry, dt) {
    const step = dt * entry.timeScale
    const mixBefore = entry.mixTime
    entry.lastTime = entry.fresh ? -1 : entry.time
    entry.fresh = false
    entry.time += step
    entry.mixTime += step
    if (sk) this.fireEvents(sk, entry)
    if (entry.previous) {
      // The entry fading out keeps playing, firing its events, only until the mix ends.
      const chain = previousEntries(entry)
      const fadeReal =
        entry.timeScale > 0 ? Math.max(0, entry.mixDuration - mixBefore) / entry.timeScale : 0
      const previousDt = Math.min(dt, fadeReal)
      for (const previous of chain) {
        previous.lastTime = previous.time
        previous.time += previousDt * previous.timeScale
        if (sk) this.fireEvents(sk, previous)
      }
      if (entry.mixTime >= entry.mixDuration) {
        for (const previous of chain) this.notify('end', previous)
        entry.previous = null
      }
    }
  }

  /** Fires the events and completions between an entry's last and current time. */
  fireEvents(sk, entry) {
    const anim = sk.animations[entry.animation]
    if (!anim) return
    const d = anim.duration
    const from = entry.lastTime
    const to = entry.time
    if (to < from) return
    const fire = (t0, t1, loop) => {
      for (const e of anim.events) {
        if (e.time > t0 && e.time <= t1) this.notify('event', entry, eventData(sk, e, loop))
      }
    }
    if (!entry.looping || d <= 0) {
      fire(from, Math.min(to, d), 0)
      if (from < d && to >= d) this.notify('complete', entry)
      return
    }
    // Looping: fire per loop crossed.
    const startLoop = Math.floor(Math.max(from, 0) / d)
    const endLoop = Math.floor(to / d)
    for (let loop = startLoop; loop <= endLoop; loop++) {
      const t0 = loop === startLoop ? from - loop * d : -1
      const t1 = loop === endLoop ? to - loop * d : d
      fire(t0, t1, loop)
      if (loop < endLoop) this.notify('complete', entry)
    }
  }

  /** Resets `pose` to setup, applies every track in order and updates world transforms. */
  apply(sk, pose) {
    pose.reset(sk)
    pose.physicsDelta = this.physicsDelta
    this.physicsDelta = 0
    for (const entry of this.tracks) {
      if (!entry) continue
      const chain = [...previousEntries(entry)].reverse()
      chain.push(entry)
      const base = entry.track > 0 && chain.length > 1 ? pose.capture() : null
      const weights = new Array(chain.length).fill(0)
      let remaining = 1
      for (let i = chain.length - 1; i >= 1; i--) {
        weights[i] = remaining * chain[i].mix() * chain[i].alpha
        remaining *= 1 - chain[i].mix()
      }
      weights[0] = remaining * chain[0].alpha
      const alphas = new Array(chain.length).fill(0)
      let suffix = 0
      for (let i = chain.length - 1; i >= 0; i--) {
        const denom = 1 - suffix
        alphas[i] = denom > 0 ? Math.min(1, weights[i] / denom) : 0
        suffix += weights[i]
      }
      let selected = chain[0].alpha >= 0.5 ? chain[0] : null
      for (let i = 1; i < chain.length; i++) {
        if (chain[i].mix() >= 0.5) selected = chain[i].alpha >= 0.5 ? chain[i] : null
      }
      for (let i = 0; i < chain.length; i++) {
        const current = chain[i]
        applyEntry(
          sk,
          pose,
          current,
          alphas[i],
          i > 0,
          i > 0 ? base : null,
          current === selected
        )
      }
    }
    pose.updateWorld(sk)
  }
}

/** An event key merged with its definition (keys override the definition's values). */
function eventData(sk, key, loop) {
  const def = sk.events.find((e) => e.name === key.name) ?? {}
  return {
    name: key.name,
    time: key.time,
    loop,
    int: key.int ?? def.int ?? 0,
    float: key.float ?? def.float ?? 0,
    string: key.string ?? def.string ?? null,
    audio: def.audio ?? null,
    volume: key.volume ?? def.volume ?? 1,
    balance: key.balance ?? def.balance ?? 0,
  }
}

export function remEuclid(a, b) {
  return ((a % b) + b) % b
}

function previousEntries(entry) {
  const out = []
  for (let previous = entry.previous; previous; previous = previous.previous) out.push(previous)
  return out
}

function applyEntry(sk, pose, entry, alpha, fadeOmitted = false, omitted = null, discrete = null) {
  const anim = sk.animations[entry.animation]
  if (!anim || alpha <= 0) return
  const time =
    entry.looping && anim.duration > 0
      ? remEuclid(entry.time, anim.duration)
      : Math.min(entry.time, anim.duration)
  pose.apply(sk, anim, time, Math.min(1, alpha), fadeOmitted, omitted, discrete)
}
