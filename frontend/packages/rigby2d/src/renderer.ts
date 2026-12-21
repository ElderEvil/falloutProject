import { drawGesture, gestures, poseGesture } from './gestures'
import { Pose, WebGLRenderer, parseAtlas, type Skeleton, type TextureLookup } from '../runtime'
import { REGIONS, ATLAS_IMAGES, atlasPage } from './rigbyStudy'
import {
  isMeleeAttack,
  meleeContact,
  isSpecialistAttack,
  specialistContact,
  type SourceSex,
} from './sourceMotion'

export type CombatBeat = { phase: 'prepare' | 'impact'; seconds: number }
export type PlaybackState = { clip: string; speed: number; beat?: CombatBeat }
export type AtlasPage = keyof typeof ATLAS_IMAGES

type Tick = (seconds: number) => void

// One offscreen context for all actors. Each actor keeps a small 2D
// canvas so clipping, travel, hover and stacking remain owned by the room.
function createStage() {
  const surface = document.createElement('canvas')
  const size = 160
  surface.width = surface.height = size
  const gl = surface.getContext('webgl', { premultipliedAlpha: true })
  if (!gl) return undefined
  const renderer = new WebGLRenderer(gl)
  const pages = new Map<AtlasPage, Promise<TextureLookup>>()
  const combined = new Map<string, Promise<TextureLookup>>()
  const textures = new Set<WebGLTexture>()
  const ticks = new Set<Tick>()
  let frame = 0
  let last = 0
  function update(now: number) {
    if (now - last >= 50) {
      for (const tick of ticks) tick(Math.min(now - last, 100) / 1000)
      last = now
    }
    if (ticks.size) frame = requestAnimationFrame(update)
  }
  async function load(page: AtlasPage) {
    const image = new Image()
    image.src = ATLAS_IMAGES[page]
    await image.decode()
    if (stage?.surface !== surface) return () => null
    const text = atlasPage(page)
    const lookup = renderer.atlasTextures(parseAtlas(text), { [page]: image })
    const entry = lookup(Object.keys(REGIONS).find((key) => REGIONS[key]?.page === page)!)
    if (entry) textures.add(entry.tex.texture)
    return lookup
  }
  function lookup(page: AtlasPage) {
    if (!pages.has(page)) pages.set(page, load(page))
    return pages.get(page)!
  }
  function lookups(keys: AtlasPage[]) {
    const id = [...keys].sort().join('|')
    if (!combined.has(id)) {
      combined.set(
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
  return {
    surface,
    renderer,
    gl,
    size,
    lookup,
    lookups,
    subscribe(tick: Tick) {
      if (!ticks.size) frame = requestAnimationFrame(update)
      ticks.add(tick)
      return () => {
        ticks.delete(tick)
        if (ticks.size) return
        cancelAnimationFrame(frame)
        for (const texture of textures) gl.deleteTexture(texture)
        renderer.dispose()
        gl.getExtension('WEBGL_lose_context')?.loseContext()
        stage = undefined
      }
    },
  }
}
let stage: ReturnType<typeof createStage>

export function resolveAnimation<T extends { name: string }>(animations: T[], clip: string) {
  return (
    animations.find((a) => a.name === clip) ??
    (clip.startsWith('attack') || clip === 'kick'
      ? animations.find((a) => a.name === 'attack')
      : undefined) ??
    (clip.startsWith('hit') ? animations.find((a) => a.name === 'hit') : undefined) ??
    animations.find((a) => a.name === 'idle')
  )
}

export function animateRig(
  canvas: HTMLCanvasElement,
  rig: { skeleton: Skeleton; pages: AtlasPage[]; height: number; sex: SourceSex },
  state: () => PlaybackState,
  ready?: (visible: boolean) => void
) {
  const { skeleton, pages, height, sex } = rig
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  const shared = (stage ??= createStage())
  if (!shared) return undefined
  const { gl, surface, renderer, size } = shared
  const pose = new Pose(skeleton)
  const scale = size / height
  let previous = ''
  let previousPhase: CombatBeat['phase'] | undefined
  let time = 0
  let lookup: TextureLookup | undefined
  const stop = shared.subscribe((dt) => {
    if (!lookup) return
    if (gl.isContextLost()) {
      ready?.(false)
      return
    }
    const { clip: requested, speed, beat } = state()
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
    if (!speed && previous === clip) return
    if (previous !== clip || previousPhase !== beat?.phase) time = 0
    previousPhase = beat?.phase
    let sample = time % animation.duration
    // The opening frame of the punch is the authored fists-up stance.
    if (guard) sample = 0
    else if (beat && (clip.startsWith('hit') || clip === 'Fight_Attack')) {
      sample = animation.duration * Math.min(1, time / beat.seconds)
    } else if (beat && (isMeleeAttack(clip) || clip === 'kick' || isSpecialistAttack(clip))) {
      const contact = isSpecialistAttack(clip)
        ? specialistContact(sex, clip)
        : meleeContact(sex, clip)
      const progress = Math.min(1, time / beat.seconds)
      sample =
        beat.phase === 'prepare'
          ? contact * progress
          : contact + (animation.duration - contact) * progress
    }
    pose.reset(skeleton)
    pose.apply(skeleton, animation, sample, 1)
    if (gesture) poseGesture(pose, skeleton, clip, time)
    time += dt * speed
    const root = pose.local[0]
    root.x = size / 2
    root.y = 4
    root.scale_x = root.scale_y = scale
    pose.updateWorld(skeleton)
    gl.clear(gl.COLOR_BUFFER_BIT)
    renderer.begin(size, size, { x: size / 2, y: size / 2, zoom: 1 })
    renderer.drawSkeleton(skeleton, pose, lookup)
    renderer.end()
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (gesture || clip === 'sit') {
      drawGesture(ctx, surface, pose, skeleton, clip, time)
    } else ctx.drawImage(surface, 0, 0, canvas.width, canvas.height)
    if (previous !== clip) {
      previous = canvas.dataset.clip = clip
      ready?.(true)
    }
  })
  shared
    .lookups(pages)
    .then((value) => (lookup = value))
    .catch((error) => console.warn('Rigby2D artwork unavailable', error))
  return stop
}
