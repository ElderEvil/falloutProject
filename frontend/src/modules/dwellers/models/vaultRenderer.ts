import { Pose, WebGLRenderer, parseAtlas, type TextureLookup } from '../../../../vendor/rigby2d'
import {
  ASSEMBLED,
  ASSEMBLED_IDS,
  bodySex,
  type AssembledBody,
  REGIONS,
  ATLAS_IMAGES,
  atlasPage,
  createStudySkeleton,
} from '../dev/models/rigbyStudy'
import { isRaiderLook, type RaiderLook } from '@/core/utils/creatureAssets'
import { petRig, type PetLook } from '../dev/models/petRig'
import type { CombatBeat } from '@/modules/combat/models/playback'
import {
  isMeleeAttack,
  meleeContact,
  isSpecialistAttack,
  specialistContact,
} from '../dev/models/sourceMotion'
import { raiderAtlasPages, raiderBody, raiderRig } from '../dev/models/raiderRig'

type Page = keyof typeof ATLAS_IMAGES
type Tick = (seconds: number) => void

// One offscreen context for the entire vault. Each resident keeps a small 2D
// canvas so clipping, travel, hover and stacking remain owned by the room.
function createStage() {
  const surface = document.createElement('canvas')
  const size = 160
  surface.width = surface.height = size
  const gl = surface.getContext('webgl', { premultipliedAlpha: true })
  if (!gl) return undefined
  const renderer = new WebGLRenderer(gl)
  const pages = new Map<Page, Promise<TextureLookup>>()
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
  async function load(page: Page) {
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
  function lookup(page: Page) {
    if (!pages.has(page)) pages.set(page, load(page))
    return pages.get(page)!
  }
  function lookups(keys: Page[]) {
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

// Alternate names used by the vault's legendary templates.
const aliases = new Map([
  ['colonel autumn', 'augustus autumn'],
  ['dr. li', 'madison li'],
  ['elder lyons', 'owyn lyons'],
])

function resolveBody(model: string): AssembledBody | 'snip-snip' | undefined {
  const key = model.trim().toLowerCase()
  if (key === 'snip snip') return 'snip-snip'
  const name = aliases.get(key) ?? key
  return ASSEMBLED_IDS.find((id) => ASSEMBLED.characters[id].name.toLowerCase() === name)
}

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

export function animateVaultActor(
  canvas: HTMLCanvasElement,
  model: string | PetLook | RaiderLook,
  state: () => { clip: string; speed: number; beat?: CombatBeat },
  ready?: (visible: boolean) => void
) {
  const raider = isRaiderLook(model)
  const body = typeof model === 'string' ? resolveBody(model) : undefined
  if (!body && !raider && typeof model === 'string') return undefined
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  const shared = (stage ??= createStage())
  if (!shared) return undefined
  const { gl, surface, renderer, size } = shared
  const robot = body === 'snip-snip'
  const sex = bodySex(raider ? raiderBody(model.variant) : (body ?? 'male'))
  const skeleton =
    typeof model === 'string'
      ? createStudySkeleton(body!, false, undefined, undefined, 'live')
      : raider
        ? raiderRig(model)
        : petRig(model)
  const pose = new Pose(skeleton)
  const scale = size / (robot ? 300 : body || raider ? 390 : 460)
  const pages: Page[] = raider
    ? (raiderAtlasPages(model) as Page[])
    : [robot ? 'cast.webp' : body ? 'characters.webp' : 'pets.webp']
  let previous = ''
  let time = 0
  let lookup: TextureLookup | undefined
  const stop = shared.subscribe((dt) => {
    if (!lookup) return
    if (gl.isContextLost()) {
      ready?.(false)
      return
    }
    const { clip: requested, speed, beat } = state()
    const animation = resolveAnimation(skeleton.animations, requested)
    if (!animation) {
      ready?.(false)
      return
    }
    const clip = animation.name
    if (!speed && previous === clip) return
    if (previous !== clip) time = 0
    let sample = time % animation.duration
    // CombatantMotion remounts the actor at impact. Start the second beat
    // at contact even when the windup was shortened by accelerated playback.
    if (beat && clip.startsWith('hit')) {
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
    ctx.drawImage(surface, 0, 0, canvas.width, canvas.height)
    if (previous !== clip) {
      previous = canvas.dataset.clip = clip
      ready?.(true)
    }
  })
  shared
    .lookups(pages)
    .then((value) => (lookup = value))
    .catch((error) => console.warn('Vault artwork unavailable', error))
  return stop
}
