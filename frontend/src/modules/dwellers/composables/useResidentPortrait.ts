import { computed, ref, watch, type Ref } from 'vue'
import { createSharedComposable, useIntersectionObserver } from '@vueuse/core'
import { useVisualEffects } from '@/core/composables/useVisualEffects'
import { dwellerRigModel, isGenericRigModel } from '../models/dwellerRig'
import { faceFor } from '../models/roomMotion'
import type { Dweller, DwellerShort } from '../models/dweller'

const useEffects = createSharedComposable(useVisualEffects)
const stills = new Map<string, string>()
type Listener = (url: string) => void
const waiting = new Map<string, Set<Listener>>()
const defaults =
  /^\/static\/dweller_(?:images|thumbnails)\/(?:base\/|variants\/(?:adult|elder|cuts)\/)?FOS_Dw_Default_Human_(?:Elder_)?(?:Male|Female)(?:_Skin[A-Za-z]+_(?:Hair|Cut)[A-Za-z]+)?\.webp$/

function recipe(resident: Dweller | DwellerShort, source: string) {
  if (!defaults.test(source) || resident.rarity === 'legendary') return undefined
  const model = dwellerRigModel(resident)
  if (!model || !isGenericRigModel(model)) return undefined
  const attrs = resident.visual_attributes
  const appearance = {
    hair_style: typeof attrs?.hair_style === 'string' ? attrs.hair_style : undefined,
    hair_color: typeof attrs?.hair_color === 'string' ? attrs.hair_color : undefined,
    facial_hair: typeof attrs?.facial_hair === 'string' ? attrs.facial_hair : undefined,
    headgear: typeof attrs?.headgear === 'string' ? attrs.headgear : undefined,
    skin_tone: typeof attrs?.skin_tone === 'string' ? attrs.skin_tone : undefined,
    expression: typeof attrs?.expression === 'string' ? attrs.expression : undefined,
    build: typeof attrs?.build === 'string' ? attrs.build : undefined,
    makeup: typeof attrs?.makeup === 'string' ? attrs.makeup : undefined,
    distinguishing_features: Array.isArray(attrs?.distinguishing_features)
      ? attrs.distinguishing_features
      : undefined,
    accessory: typeof attrs?.accessory === 'string' ? attrs.accessory : undefined,
  }
  const outfit = 'outfit' in resident ? resident.outfit?.name : resident.outfit_name
  const pregnant = 'is_pregnant' in resident && resident.is_pregnant
  return {
    model,
    appearance,
    outfit,
    pregnant,
    source: source.replace('/dweller_thumbnails/', '/dweller_images/'),
  }
}

type Recipe = NonNullable<ReturnType<typeof recipe>>

async function capture(
  { model, appearance, outfit, pregnant, source }: Recipe,
  animateVaultActor: typeof import('../models/vaultRenderer').animateVaultActor
) {
  const canvas = document.createElement('canvas')
  const state = () => ({
    clip: 'idle',
    speed: 0,
    expression: faceFor('idle', undefined, false, appearance.expression),
  })
  let stop: (() => void) | undefined
  try {
    const ready = await new Promise<boolean>((resolve) => {
      stop = animateVaultActor(
        canvas,
        model,
        state,
        resolve,
        undefined,
        source,
        true,
        pregnant,
        outfit,
        appearance
      )
      if (!stop) resolve(false)
    })
    if (!ready) return undefined
    // Crop the square actor stage to the existing full-length portrait frame.
    const still = document.createElement('canvas')
    still.width = 150
    still.height = 300
    const ctx = still.getContext('2d')
    if (!ctx) return undefined
    const height = canvas.height / (Number(canvas.style.getPropertyValue('--frame-scale')) || 1)
    ctx.drawImage(
      canvas,
      canvas.width / 2 - height / 4,
      (canvas.height - height) / 2,
      height / 2,
      height,
      0,
      0,
      150,
      300
    )
    return still.toDataURL()
  } finally {
    stop?.()
  }
}

// Skip items scrolled out of view and start at most one new pose per frame.
let next = Promise.resolve()
async function render(key: string, look: Recipe, listeners: Set<Listener>) {
  try {
    const { animateVaultActor } = await import('../models/vaultRenderer')
    next = next.then(() =>
      listeners.size ? new Promise<void>((done) => requestAnimationFrame(() => done())) : undefined
    )
    await next
    if (!listeners.size) return
    const url = await capture(look, animateVaultActor)
    if (!url) return
    if (stills.size >= 128) stills.delete(stills.keys().next().value!)
    stills.set(key, url)
    for (const listener of listeners) listener(url)
  } catch (error) {
    console.warn('Unable to render resident portrait', error)
  } finally {
    waiting.delete(key)
  }
}

export function useResidentPortrait(
  image: Ref<HTMLImageElement | null>,
  resident: () => Dweller | DwellerShort | null | undefined,
  source: () => string | null | undefined
) {
  const { livingVault } = useEffects()
  const look = computed(() => {
    const person = resident()
    const url = source()
    return person && url && livingVault.value ? recipe(person, url) : undefined
  })
  const visible = ref(false)
  const still = ref<string>()
  useIntersectionObserver(
    () => (look.value ? image.value : null),
    (entries) => {
      visible.value = entries.some((entry) => entry.isIntersecting)
    }
  )
  const key = computed(() => look.value && JSON.stringify(look.value))
  watch([key, visible], ([id, shown], [previous], cleanup) => {
    if (id !== previous) still.value = undefined
    if (!shown || !id || !look.value || still.value) return
    still.value = stills.get(id)
    if (still.value) return
    const show = (url: string) => {
      still.value = url
    }
    const listeners = waiting.get(id) ?? new Set<Listener>()
    listeners.add(show)
    if (!waiting.has(id)) {
      waiting.set(id, listeners)
      void render(id, look.value, listeners)
    }
    cleanup(() => listeners.delete(show))
  })
  return still
}
