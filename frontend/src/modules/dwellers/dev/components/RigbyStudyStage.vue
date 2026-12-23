<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watchEffect } from 'vue'
import {
  Pose,
  WebGLRenderer,
  parseAtlas,
  readSkeletonJson,
  writeSkeletonJson,
  type Skeleton,
  type TextureLookup,
} from '@fallout/rigby2d'
import {
  ATLAS_IMAGES,
  ATLAS_TEXT,
  PET_ATLAS,
  REGIONS,
  stride,
  createStudySkeleton,
  type ModularBody,
  type StudyLook,
  type StudyWeapon,
} from '@fallout/rigby2d/dwellers'
import { layoutPage } from '@fallout/rigby2d/races'
import type { RobotTools } from '@fallout/rigby2d/cast'
import { petRig, type PetLook } from '@fallout/rigby2d/pets'
import type { SourceClip } from '@fallout/rigby2d/motion'
import { getErrorMessage } from '@/core/utils/errorHandler'

const props = defineProps<{
  pet?: PetLook
  petClip?: string
  body: ModularBody
  tools?: RobotTools
  weapon: StudyWeapon
  look?: StudyLook
  clip: SourceClip
  phase: number
  cycle?: number
  closeUp: boolean
  mirrored: boolean
  bones: boolean
  mode: 'single' | 'crowd'
  reload: number
  flavor?: boolean
}>()
const emit = defineEmits<{
  metrics: [value: { milliseconds: number; actors: number; drawCalls: number }]
  ready: []
}>()
const canvas = ref<HTMLCanvasElement>()
const overlay = ref<HTMLCanvasElement>()
const ready = ref(false)
const error = ref('')
let renderer: WebGLRenderer | undefined
let lookup: TextureLookup = () => null
let gl: WebGLRenderingContext | null = null
let disposed = false
let actors: Array<{ skeleton: Skeleton; pose: Pose }> = []
let signature = ''
let reportAt = 0
const textures = new Set<WebGLTexture>()

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`Could not load character artwork: ${url}`))
    image.src = url
  })
}

onMounted(async () => {
  try {
    const entries = await Promise.all(
      Object.entries(ATLAS_IMAGES)
        .filter(([name]) => name === layoutPage(name))
        .map(async ([name, url]) => [name, await loadImage(url)] as const)
    )
    if (disposed || !canvas.value) return
    gl = canvas.value.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    })
    if (!gl)
      throw new Error('WebGL is unavailable. Enable browser hardware acceleration to view the rig.')
    renderer = new WebGLRenderer(gl)
    const images = Object.fromEntries(entries)
    lookup = renderer.atlasTextures(parseAtlas(ATLAS_TEXT + '\n\n' + PET_ATLAS), images)
    for (const name of Object.keys(REGIONS)) {
      const entry = lookup(name)
      if (entry) textures.add(entry.tex.texture)
    }
    ready.value = true
    emit('ready')
  } catch (cause) {
    console.error('[Rigby study] Failed to initialize renderer', cause)
    error.value = getErrorMessage(cause)
  }
})
onBeforeUnmount(() => {
  disposed = true
  for (const texture of textures) gl?.deleteTexture(texture)
  renderer?.dispose()
})

watchEffect(() => {
  if (!ready.value || !renderer || !gl || !canvas.value || !overlay.value) return
  const start = performance.now()
  const robot = !props.pet && props.body === 'snip-snip'
  const humanoid = !props.pet && !robot
  const key = `${JSON.stringify(props.pet ?? props.tools ?? props.look)}-${props.mode}-${props.body}-${props.reload}-${props.flavor ? 'flavor' : ''}`
  const changed = key !== signature
  if (changed) {
    const original = props.pet
      ? petRig(props.pet)
      : createStudySkeleton(
          props.body,
          false,
          props.look,
          props.tools,
          'lab',
          undefined,
          props.flavor
        )
    const { skeleton } = readSkeletonJson(
      JSON.parse(JSON.stringify(writeSkeletonJson(original).json))
    )
    if (humanoid) skeleton.skin = props.body
    actors = Array.from({ length: props.mode === 'crowd' ? 36 : 1 }, () => ({
      skeleton,
      pose: new Pose(skeleton),
    }))
    signature = key
  }
  const width = canvas.value.width
  const height = canvas.value.height
  const ctx = overlay.value.getContext('2d')!
  ctx.clearRect(0, 0, width, height)
  const styles = getComputedStyle(canvas.value)
  const theme = styles.color
  const jointColor = styles.getPropertyValue('--color-warning').trim() || theme
  ctx.strokeStyle = theme
  ctx.globalAlpha = 0.1
  ctx.lineWidth = 1
  for (let x = 0; x <= width; x += 40) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, height)
    ctx.stroke()
  }
  for (let y = 0; y <= height; y += 40) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(width, y)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  gl.viewport(0, 0, width, height)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  renderer.begin(width, height, { x: width / 2, y: height / 2, zoom: 1 })
  const columns = props.mode === 'crowd' ? 9 : 1
  const detail = props.closeUp && humanoid && props.mode === 'single'
  const scale = detail
    ? 1.98
    : props.mode === 'crowd'
      ? props.pet
        ? 0.24
        : 0.3
      : robot
        ? 1.4
        : 1.1
  actors.forEach(({ skeleton, pose }, actorIndex) => {
    const direction = props.mirrored ? -1 : 1
    const cx =
      props.cycle === undefined
        ? (((actorIndex % columns) + 0.5) * width) / columns
        : width / 2 + (props.cycle + props.phase - 4) * stride * scale * direction
    const floor =
      props.mode === 'crowd' ? height - (Math.floor(actorIndex / columns) + 1) * 132 : 72
    pose.reset(skeleton)
    // Apply equipment first so the clip can stow it while hands are busy.
    if (humanoid) {
      const weapon = skeleton.slots.findIndex((slot) => slot.name === 'weapon')
      pose.attachment[weapon] = props.weapon === 'none' ? null : props.weapon
    }
    const animationName = props.petClip ?? props.clip
    const animation = skeleton.animations.find((a) => a.name === animationName)!
    const phase = animationName.startsWith('dead')
      ? props.phase
      : (props.phase + (props.mode === 'crowd' ? actorIndex / 36 : 0)) % 1
    pose.apply(skeleton, animation, phase * animation.duration, 1)
    const root = pose.local[0]!
    root.x = cx
    root.y = floor
    root.scale_x = scale * (props.mirrored ? -1 : 1)
    root.scale_y = scale
    pose.updateWorld(skeleton)
    if (detail) {
      const head = pose.world[skeleton.bones.findIndex((b) => b.name === 'head')]
      root.x += width / 2 - head.tx
      root.y += height * 0.51 - head.ty
      pose.updateWorld(skeleton)
    }
    renderer!.drawSkeleton(skeleton, pose, lookup)
    ctx.fillStyle = theme
    ctx.globalAlpha = detail ? 0 : 0.25
    ctx.beginPath()
    const shadowX = props.pet ? (pose.world[1]!.tx + pose.world[2]!.tx) / 2 : cx
    ctx.ellipse(
      shadowX,
      height - floor + (robot ? 0 : 7),
      (props.pet ? 95 : 52) * scale,
      7 * scale,
      0,
      0,
      Math.PI * 2
    )
    ctx.fill()
    ctx.globalAlpha = 1
    if (props.bones) {
      ctx.strokeStyle = jointColor
      ctx.lineWidth = props.mode === 'crowd' ? 1 : 2
      skeleton.bones.forEach((bone, i) => {
        if (!i || bone.name === 'weapon') return
        const world = pose.world[i]!
        const parent = bone.parent === null ? undefined : pose.world[bone.parent]
        if (parent && bone.parent !== 0) {
          ctx.beginPath()
          ctx.moveTo(parent.tx, height - parent.ty)
          ctx.lineTo(world.tx, height - world.ty)
          ctx.stroke()
        }
        ctx.beginPath()
        ctx.arc(world.tx, height - world.ty, 3, 0, Math.PI * 2)
        ctx.fillStyle = theme
        ctx.fill()
      })
    }
    if (!detail && props.mode !== 'crowd') {
      ctx.fillStyle = theme
      ctx.font = '15px monospace'
      ctx.textAlign = 'center'
      ctx.fillText(
        props.pet ? props.pet.species.toUpperCase() : robot ? 'SNIP SNIP' : 'THREE-QUARTER STUDY',
        width / 2,
        32
      )
      ctx.globalAlpha = 0.55
      ctx.font = '12px monospace'
      ctx.fillText(
        props.pet ? 'PET  /  30 FPS' : robot ? 'ROBOT  /  30 FPS' : 'SOURCE ART / SHARED RIG',
        width / 2,
        height - 23
      )
      ctx.globalAlpha = 1
    }
  })
  renderer.end()
  const elapsed = performance.now() - start
  if (changed || start - reportAt > 400) {
    emit('metrics', { milliseconds: elapsed, actors: actors.length, drawCalls: renderer.drawCalls })
    reportAt = start
  }
})
</script>

<template>
  <!-- @vue-ignore -->
  <div
    class="relative aspect-[15/7] w-full overflow-hidden bg-surface-sunken text-theme-primary"
    :data-ready="ready"
    :data-phase="phase.toFixed(3)"
    :data-mode="mode"
    data-testid="rigby-stage"
  >
    <canvas
      ref="canvas"
      width="1200"
      height="560"
      class="absolute inset-0 size-full"
      aria-label="Animated dwellers rendered by Rigby2D"
    />
    <canvas
      ref="overlay"
      width="1200"
      height="560"
      class="pointer-events-none absolute inset-0 size-full"
      aria-hidden="true"
    />
    <p v-if="error" role="alert" class="absolute inset-x-6 top-1/2 text-center text-danger">
      {{ error }}
    </p>
    <p v-else-if="!ready" role="status" class="absolute inset-x-6 top-1/2 text-center">
      Loading the wardrobe…
    </p>
  </div>
</template>
