import { isStudyWeapon, isMeleeWeapon, muzzlePoint, muzzles } from './studyWeapons'
import { drawGesture, gestures, poseGesture, seated } from './gestures'
import { Pose, WebGLRenderer, parseAtlas, type Skeleton, type TextureLookup } from '../runtime'
import { REGIONS, ATLAS_IMAGES, atlasPage, atlasRegionNames } from './rigbyStudy'
import { wardrobeImages } from './wardrobe'
import {
  isKickClip,
  isMeleeAttack,
  isSourceClip,
  meleeContact,
  sourceCuesBetween,
  swingStart,
  isSpecialistAttack,
  specialistContact,
  type SourceEvent,
  type SourceSex,
} from './sourceMotion'

export type CombatBeat = { phase: 'prepare' | 'impact'; seconds: number; contact?: number }
export type RigCue = { clip: string; event: SourceEvent }
export type Expression =
  | 'normal'
  | 'smile'
  | 'sad'
  | 'angry'
  | 'kiss'
  | 'fear'
  | 'laugh'
  | 'smirk'
  | 'skeptical'
  | 'sick'
  | 'dead'
export type ClipBounds = readonly number[]
export type ClipTransform = { scale: number; x: number; y: number }
export type PlaybackState = {
  expression?: Expression
  clip: string
  speed: number
  beat?: CombatBeat
}
export type AtlasPage = keyof typeof ATLAS_IMAGES | keyof typeof wardrobeImages

type Tick = (now: number, group: number, busy: boolean) => (() => void) | undefined

const size = 160
export const dwellerPadding = 8
const tile = size + 2 * dwellerPadding

// One offscreen context for all actors. Each actor keeps a small 2D
// canvas so clipping, travel, hover and stacking remain owned by the room.
function createStage() {
  const surface = document.createElement('canvas')
  surface.width = surface.height = tile * 2
  const gl = surface.getContext('webgl', { premultipliedAlpha: true })
  if (!gl) return undefined
  const renderer = new WebGLRenderer(gl)
  const pages = new Map<AtlasPage, Promise<TextureLookup>>()
  const combined = new Map<string, Promise<TextureLookup>>()
  const loose = new Map<string, Promise<TextureLookup>>()
  const textures = new Set<WebGLTexture>()
  const ticks = new Set<Tick>()
  let frame = 0
  // One busy grid cohort typically has 12–14 actors. Grow only for ambient batches.
  const columns = 4
  let disposal: ReturnType<typeof setTimeout> | undefined
  const copies: Array<() => void> = []
  function flushCopies() {
    for (const copy of copies) copy()
    copies.length = 0
  }
  const viewport = (pixels: number, batch: boolean) => {
    if (!batch || copies.length === columns * columns) flushCopies()
    // Padded dwellers and smaller pet frames share a batch without overlapping.
    const stride = pixels <= 128 ? 128 : tile
    const extent = batch ? stride * columns : pixels
    if (surface.width < extent) surface.width = surface.height = extent
    const x = (copies.length % columns) * stride
    const y = Math.floor(copies.length / columns) * stride
    gl.viewport(x, y, pixels, pixels)
    if (!copies.length) gl.clear(gl.COLOR_BUFFER_BIT)
    return { x, y: surface.height - y - pixels }
  }
  const draws: Array<() => void> = []
  let group = 0
  function update(now: number) {
    // CSS timeline reads can force layout. Sample every due actor before changing any canvas.
    for (const tick of ticks) {
      const draw = tick(now, group, ticks.size > 16)
      if (draw) draws.push(draw)
    }
    for (const draw of draws) draw()
    draws.length = 0
    flushCopies()
    group = (group + 1) % 6
    if (ticks.size) frame = requestAnimationFrame(update)
  }
  async function load(page: AtlasPage) {
    const url =
      page in ATLAS_IMAGES
        ? ATLAS_IMAGES[page as keyof typeof ATLAS_IMAGES]
        : wardrobeImages[page as keyof typeof wardrobeImages]
    // Decode large raster sheets off the input path. WebGL ignores its
    // unpack premultiplication flag for ImageBitmap, so request straight alpha here.
    if (page.endsWith('.svg') || typeof createImageBitmap !== 'function') {
      const image = new Image()
      image.src = url
      await image.decode()
      return upload(page, image)
    }
    const response = await fetch(url)
    const bitmap = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none' })
    try {
      return upload(page, bitmap)
    } finally {
      bitmap.close()
    }
  }
  function upload(page: AtlasPage, image: ImageBitmap | HTMLImageElement) {
    if (stage?.surface !== surface) return () => null
    const text = atlasPage(page)
    const pageLookup = renderer.atlasTextures(parseAtlas(text), { [page]: image })
    const first = atlasRegionNames(page)[0]
    const entry = first && pageLookup(first)
    if (entry) textures.add(entry.tex.texture)
    return pageLookup
  }
  // A failed download must be retryable while the shared stage stays alive.
  function remember<K>(
    cache: Map<K, Promise<TextureLookup>>,
    key: K,
    pending: Promise<TextureLookup>
  ) {
    cache.set(key, pending)
    void pending.catch(() => cache.delete(key))
  }
  function lookup(page: AtlasPage) {
    if (!pages.has(page)) remember(pages, page, load(page))
    return pages.get(page)!
  }
  function lookups(keys: AtlasPage[]) {
    const id = [...keys].sort().join('|')
    if (!combined.has(id)) {
      remember(
        combined,
        id,
        Promise.all(keys.map((key) => lookup(key))).then((loaded) => (name: string) => {
          for (const current of loaded) {
            const entry = current(name)
            if (entry) return entry
          }
          return null
        })
      )
    }
    return combined.get(id)!
  }
  function looseTextures(images: Record<string, string>) {
    const id = Object.entries(images)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, url]) => `${name}=${url}`)
      .join('|')
    if (!loose.has(id)) {
      remember(
        loose,
        id,
        Promise.all(
          Object.entries(images).map(async ([name, url]) => {
            const image = new Image()
            image.crossOrigin = 'anonymous'
            image.src = url
            await image.decode()
            if (stage?.surface !== surface) return () => null
            const current = renderer.imageTextures({ [name]: image })
            const entry = current(name)
            if (entry) textures.add(entry.tex.texture)
            return current
          })
        ).then((loaded) => (target: string) => {
          for (const current of loaded) {
            const entry = current(target)
            if (entry) return entry
          }
          return null
        })
      )
    }
    return loose.get(id)!
  }
  return {
    surface,
    viewport,
    copies,
    renderer,
    gl,
    lookup,
    lookups,
    looseTextures,
    subscribe(tick: Tick) {
      if (!ticks.size) {
        clearTimeout(disposal)
        frame = requestAnimationFrame(update)
      }
      ticks.add(tick)
      return () => {
        if (!ticks.delete(tick) || ticks.size) return
        cancelAnimationFrame(frame)
        // A scroll brings more still portraits into view. Stop ticking immediately,
        // but avoid decoding and uploading the whole atlas for every new row.
        disposal = setTimeout(() => {
          for (const texture of textures) gl.deleteTexture(texture)
          renderer.dispose()
          gl.getExtension('WEBGL_lose_context')?.loseContext()
          stage = undefined
        }, 3000)
      }
    },
  }
}
let stage: ReturnType<typeof createStage>

export function clipTransform(
  bounds: ClipBounds | undefined,
  scale: number,
  extent = size,
  pad = 4
): ClipTransform {
  const base = { scale, x: extent / 2, y: pad }
  if (!bounds) return base
  const [minX, minY, maxX, maxY] = bounds
  const left = base.x + minX * base.scale
  const right = base.x + maxX * base.scale
  const bottom = base.y + minY * base.scale
  const top = base.y + maxY * base.scale
  if (left >= pad && right <= extent - pad && bottom >= pad && top <= extent - pad) return base
  const drawable = extent - 2 * pad
  const fit = Math.min(
    scale,
    drawable / Math.max(1e-6, maxX - minX),
    drawable / Math.max(1e-6, maxY - minY)
  )
  return {
    scale: fit,
    x: extent / 2 - ((minX + maxX) / 2) * fit,
    y: pad - minY * fit,
  }
}

export function resolveAnimation<T extends { name: string }>(animations: T[], clip: string) {
  return (
    animations.find((a) => a.name === clip) ??
    (clip.startsWith('kick') ? animations.find((a) => a.name === 'kick') : undefined) ??
    (clip.startsWith('attack') || clip.startsWith('kick') || clip === 'special'
      ? animations.find((a) => a.name === 'attack')
      : undefined) ??
    (clip.startsWith('hit') ? animations.find((a) => a.name === 'hit') : undefined) ??
    (clip.startsWith('work') ? animations.find((a) => a.name === 'work') : undefined) ??
    (clip.startsWith('walk')
      ? (animations.find((a) => a.name === 'walk') ??
        animations.find((a) => ['run', 'Run', 'Walk'].includes(a.name)))
      : undefined) ??
    animations.find((a) => a.name === 'idle')
  )
}

// A raised bat reaches 531 units above the feet and a pipe can swing
// 334 units from centre. Expand the viewport without shrinking the actor.
export function meleeFrameScale(weapon: string | null | undefined) {
  return weapon && isMeleeWeapon(weapon) ? 2 : 1
}

let nextCohort = 0

/** Hold authored one-shot death and power-off poses on their final frame. */
export function clipSampleTime(clip: string, time: number, duration: number): number {
  const holding =
    /^(dead|death)/i.test(clip) || clip === 'bossDeath' || clip === 'turnOff' || clip === 'turn off'
  return holding ? Math.min(time, duration) : time % duration
}

/** A pet hops out of its carrier once, then stays on the card in its idle. */
export function clipAfterEntrance(clip: string, entered: boolean): string {
  return clip === 'CarrierSpawn' && entered ? 'Idle01' : clip
}

export function animateRig(
  canvas: HTMLCanvasElement,
  rig: {
    skeleton: Skeleton
    pages: AtlasPage[]
    humanoid?: boolean
    height: number
    displayScale?: number
    cadence?: () => 'paused' | 'light' | 'ambient' | 'normal'
    resolution?: 1 | 2
    sex: SourceSex
    images?: Record<string, string>
    framing?: Record<string, ClipBounds>
  },
  state: () => PlaybackState,
  ready?: (visible: boolean) => void,
  onCue?: (cue: RigCue) => void
) {
  const { skeleton, pages, height, sex, images, framing } = rig
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  const shared = (stage ??= createStage())
  if (!shared) return undefined
  const { gl, surface, renderer } = shared
  const pose = new Pose(skeleton)
  const baseScale = size / height
  const pad = rig.humanoid ? dwellerPadding : 0
  let previous = ''
  let previousPhase: CombatBeat['phase'] | undefined
  let time = 0
  let entered = false
  let cueFresh = false
  const weaponSlot = skeleton.slots.find((s) => s.name === 'weapon')
  const weapon = weaponSlot?.attachment
  const armed = weapon && weapon !== 'none'
  const baseFrameScale = meleeFrameScale(weapon)
  // Keep the logical camera, joints and melee margins independent of pixel density.
  let previousScale = 0
  const head = skeleton.slots.findIndex((s) => s.name === 'head')
  const hat = skeleton.slots.findIndex((s) => s.name === 'headwear')
  // Race pages carry their own expressions.
  let facesReady = pages.some((page) => page === 'faces.webp' || page.startsWith('race-'))
  let lookup: TextureLookup | undefined
  let tools: TextureLookup | undefined
  let requestedTools = false
  let repaint = false
  // Only visible attachments request their page. A missing entry skips just that attachment.
  const artwork: TextureLookup = (name) => {
    const entry = lookup?.(name)
    if (entry || REGIONS[name]?.page !== 'tools.webp') return entry ?? null
    if (tools) return tools(name)
    if (!requestedTools) {
      requestedTools = true
      shared
        .lookup('tools.webp')
        .then((value) => {
          tools = value
          repaint = true
          return undefined
        })
        .catch((error) => console.warn('Rigby2D tools unavailable', error))
    }
    return null
  }
  // Spread busy grids over successive frames. Dialogs and combat keep the
  // regular 20 Hz cadence, independent of how many rooms are visible. Light actors
  // (small vault pets) always take the spread, batched cadence.
  let last = 0
  const cohort = nextCohort++ % 6
  const stop = shared.subscribe((now, group, busy) => {
    if (!lookup) return undefined
    const cadence = rig.cadence?.()
    if (cadence === 'paused') {
      last = now
      return undefined
    }
    const ambient = cadence === 'light' || (busy && cadence === 'ambient')
    const elapsed = now - last
    if (ambient ? group !== cohort || elapsed < 75 : elapsed < 50) return undefined
    const dt = Math.min(elapsed, ambient ? 250 : 100) / 1000
    last = now
    if (gl.isContextLost()) {
      ready?.(false)
      return undefined
    }
    const playback = state()
    return () => draw(playback, dt, ambient)
  })
  const draw = (playback: PlaybackState, dt: number, ambient: boolean) => {
    if (!lookup) return
    const { speed, beat, expression } = playback
    const requested = clipAfterEntrance(playback.clip, entered)
    const guard = requested === 'guard'
    const gesture = gestures.has(requested)
    const animation = resolveAnimation(
      skeleton.animations,
      guard ? 'attack' : requested === 'doze' ? 'sit' : gesture ? 'idle' : requested
    )
    if (!animation) {
      ready?.(false)
      return
    }
    const clip = guard || gesture ? requested : animation.name
    if (!speed && previous === clip && !repaint) return
    repaint = false
    if (previous !== clip) requestedTools = false
    if (previous !== clip || previousPhase !== beat?.phase) time = 0
    if (previous !== clip) cueFresh = true
    previousPhase = beat?.phase
    let sample = clipSampleTime(clip, time, animation.duration)
    const contact =
      beat &&
      (beat.contact ??
        (isSpecialistAttack(clip)
          ? specialistContact(sex, clip)
          : isMeleeAttack(clip) || isKickClip(clip)
            ? meleeContact(sex, clip)
            : undefined))
    // The opening frame of the punch is the authored fists-up stance.
    if (guard) sample = 0
    else if (beat && contact != null) {
      const progress = Math.min(1, time / beat.seconds)
      const start = swingStart(clip)
      sample =
        beat.phase === 'prepare'
          ? start + (contact - start) * progress
          : contact + (animation.duration - contact) * progress
    } else if (beat && (clip.startsWith('hit') || clip.startsWith('Fight_Attack'))) {
      sample = animation.duration * Math.min(1, time / beat.seconds)
    }
    pose.reset(skeleton)
    pose.apply(skeleton, animation, sample, 1)
    if (expression && facesReady) {
      pose.attachment[head] = expression
      if (hat >= 0) pose.attachment[hat] = 'original'
      if (canvas.dataset.expression !== expression) canvas.dataset.expression = expression
    }
    if (gesture) poseGesture(pose, skeleton, clip, time)
    const nextTime = time + dt * speed
    if (onCue && rig.humanoid && !beat && !gesture && isSourceClip(clip) && speed > 0) {
      for (const event of sourceCuesBetween(
        sex,
        clip,
        time,
        nextTime,
        animation.duration,
        cueFresh
      )) {
        onCue({ clip, event })
      }
      cueFresh = false
    }
    time = nextTime
    if (clip === 'CarrierSpawn' && time >= animation.duration) entered = true
    const transform = clipTransform(framing?.[animation.name], baseScale, size)
    const root = pose.local[0]
    // Keep the same world scale and floor even when a prop needs a wider viewport.
    const extended = beat?.contact != null || baseFrameScale === 2
    const wide = pad && (gesture || armed || /^(attack|hit|kick|special)/.test(clip))
    const frame = extended ? size * 2 : wide ? size * 1.5 : size + 2 * pad
    const frameScale = frame / size
    root.x = transform.x + (frame - size) / 2
    root.y = transform.y + pad
    root.scale_x = root.scale_y = transform.scale
    pose.updateWorld(skeleton)
    if (
      clip.startsWith('attack') &&
      weaponSlot &&
      isStudyWeapon(weapon) &&
      weapon !== 'none' &&
      !isMeleeWeapon(weapon)
    ) {
      const point = muzzlePoint(weapon, pose.world[weaponSlot.bone])
      muzzles.set(canvas, { x: point.x / frame, y: 1 - point.y / frame })
    }
    const batch = ambient && frame <= tile && rig.resolution !== 2 && !gesture && !seated.has(clip)
    // Grid adults display at about 68 CSS pixels. Keep full detail on high-DPI screens.
    const pixels = batch && window.devicePixelRatio <= 1 ? 128 : frame * (rig.resolution ?? 1)
    const { x, y } = shared.viewport(pixels, batch)
    renderer.begin(frame, frame, { x: frame / 2, y: frame / 2, zoom: 1 })
    renderer.drawSkeleton(skeleton, pose, artwork)
    renderer.end()
    if (canvas.width !== pixels) canvas.width = canvas.height = pixels
    if (previousScale !== frameScale) {
      canvas.style.setProperty('--frame-scale', String(frameScale * (rig.displayScale ?? 1)))
      canvas.style.setProperty('--frame-floor', `${(100 * pad) / frame}%`)
      previousScale = frameScale
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (gesture || seated.has(clip)) {
      drawGesture(ctx, surface, pose, skeleton, clip, time, frame, pad)
    } else if (batch) {
      shared.copies.push(() => ctx.drawImage(surface, x, y, pixels, pixels, 0, 0, pixels, pixels))
    } else ctx.drawImage(surface, x, y, pixels, pixels, 0, 0, pixels, pixels)
    if (previous !== clip) {
      previous = canvas.dataset.clip = clip
      ready?.(true)
    }
  }
  const textures = images
    ? Promise.all([shared.lookups(pages), shared.looseTextures(images)]).then(
        ([atlas, loose]) =>
          (name: string) =>
            atlas(name) ?? loose(name)
      )
    : shared.lookups(pages)
  textures
    .then(async (value) => {
      lookup = value
      // The base head stays visible while the optional expression atlas loads.
      if (head >= 0 && hat >= 0 && pages.includes('characters.webp')) {
        lookup = await shared.lookups([...pages, 'faces.webp'])
        facesReady = true
      }
      return undefined
    })
    .catch((error) => {
      if (!lookup) ready?.(false)
      console.warn('Rigby2D artwork unavailable', error)
    })
  return stop
}
