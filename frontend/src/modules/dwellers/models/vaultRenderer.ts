import {
  ASSEMBLED,
  ASSEMBLED_IDS,
  bodySex,
  type AssembledBody,
  createStudySkeleton,
} from '@fallout/rigby2d/dwellers'
import { isRaiderLook, type RaiderLook } from '@/core/utils/creatureAssets'
import { petRig, type PetLook } from '@fallout/rigby2d/pets'
import { animateRig, type AtlasPage, type PlaybackState } from '@fallout/rigby2d/renderer'
import { raiderAtlasPages, raiderBody, raiderRig } from './raiderRig'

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

export function animateVaultActor(
  canvas: HTMLCanvasElement,
  model: string | PetLook | RaiderLook,
  state: () => PlaybackState,
  ready?: (visible: boolean) => void
) {
  const raider = isRaiderLook(model)
  const body = typeof model === 'string' ? resolveBody(model) : undefined
  if (!body && !raider && typeof model === 'string') return undefined
  const robot = body === 'snip-snip'
  const sex = bodySex(raider ? raiderBody(model.variant) : (body ?? 'male'))
  const skeleton =
    typeof model === 'string'
      ? createStudySkeleton(body!, false, undefined, undefined, 'live')
      : raider
        ? raiderRig(model)
        : petRig(model)
  const pages: AtlasPage[] = raider
    ? raiderAtlasPages(model)
    : [robot ? 'cast.webp' : body ? 'characters.webp' : 'pets.webp']
  return animateRig(
    canvas,
    { skeleton, pages, height: robot ? 300 : body || raider ? 390 : 460, sex },
    state,
    ready
  )
}
