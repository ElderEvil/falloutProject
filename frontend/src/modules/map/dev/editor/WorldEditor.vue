<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useFileDialog } from '@vueuse/core'
import { Input } from '@/core/components/ui/input'
import { Slider } from '@/core/components/ui/slider'
import { Button } from '@/core/components/ui/button'
import { TerrainScene, type HoverInfo } from '../TerrainScene'
import { sampleDataset } from '../sampleDataset'
import { terrainAtlas as atlas, worldOrigin, worldSize } from '../terrainFixture'
import { palette, sceneryRadius as radius, type Prop } from '../../terrain/assets'
import { artwork } from '../landmarks'
import { createValidator, limit, parseProject } from './world'
import { generate, saveDraft } from './draft'
import WorldGrowth from './WorldGrowth.vue'

const viewport = ref<HTMLElement>()
const { open: openWorld, onChange } = useFileDialog({
  accept: '.json',
  multiple: false,
  reset: true,
})
onChange((files) => {
  if (files?.[0]) void load(files[0])
})
const hover = shallowRef<HoverInfo | null>(null)
const seed = ref(atlas.seed)
const draftStatus = ref('Tab draft')
const busy = ref(false)
const status = ref('')
const tool = ref<Prop['kind']>()
const selected = ref(-1)
const moving = ref(false)
const history = shallowRef<Prop[][]>([atlas.scenery ?? []])
const step = ref(0)
const items = computed(() => history.value[step.value])
const current = computed(() => items.value[selected.value])
const validate = shallowRef<ReturnType<typeof createValidator>>()
const errors = computed(() => items.value.map((p) => validate.value?.(p, items.value)))
const preview = computed(() =>
  tool.value ? { kind: tool.value, x: 0, y: 0, scale: 1, rotation: 0 } : current.value
)
const target = computed(() => {
  const p = preview.value
  if (!p) return undefined
  if (!moving.value && !tool.value) return p
  const hit = hover.value
  if (!hit) return undefined
  return { ...p, x: +hit.x.toFixed(2), y: +hit.y.toFixed(2) }
})
const issueAtTarget = computed(
  () =>
    target.value &&
    validate.value?.(
      target.value,
      items.value.filter((p) => p !== current.value)
    )
)
watch([target, issueAtTarget], ([p, issue]) =>
  scene?.highlight(p?.x ?? 0, p?.y ?? 0, p ? radius(p) + 0.22 : 0, !!issue)
)
const hint = computed(() =>
  moving.value
    ? 'Click a new position'
    : tool.value
      ? 'Click to place ' + palette[tool.value]
      : 'Drag to orbit · Right-drag to pan · Scroll to zoom'
)
const layers = ref({ roads: true, rails: true, rivers: true, contours: false })
let scene: TerrainScene | undefined
let start = [0, 0]

function select(index = -1) {
  selected.value = index
  tool.value = undefined
  moving.value = false
  status.value = ''
}
function commit(next: Prop[], index: number) {
  history.value = [...history.value.slice(0, step.value + 1), next].slice(-64)
  step.value = history.value.length - 1
  select(index)
}
function change(patch: Partial<Prop>) {
  const p = { ...current.value, ...patch }
  const issue = validate.value?.(
    p,
    items.value.filter((i) => i !== current.value)
  )
  if (issue) {
    status.value = moving.value ? '' : issue
    return
  }
  commit(
    items.value.map((item, i) => (i === selected.value ? p : item)),
    selected.value
  )
}
function place(e: PointerEvent) {
  if (e.button !== 0 || Math.hypot(start[0] - e.clientX, start[1] - e.clientY) > 4) return
  const hit = scene?.pick(e)
  if (!hit) return
  const point = { x: +hit.x.toFixed(2), y: +hit.y.toFixed(2) }
  if (moving.value) {
    change(point)
    return
  }
  if (!tool.value) {
    select(items.value.findIndex((p) => Math.hypot(p.x - hit.x, p.y - hit.y) < radius(p) + 0.42))
    return
  }
  if (items.value.length >= limit) {
    status.value = 'Asset limit reached'
    return
  }
  const p = { kind: tool.value, ...point, rotation: 0, scale: 1 }
  const issue = validate.value?.(p, items.value)
  if (issue) return
  commit([...items.value, p], items.value.length)
}
function save() {
  const blob = new Blob([JSON.stringify({ ...atlas, scenery: items.value })], {
    type: 'application/json',
  })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = atlas.seed + '.world.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
async function load(file?: File, grown?: string[]) {
  busy.value = true
  status.value = ''
  try {
    if (file && file.size > 16000000) throw Error('Choose an atlas file under 16 MB.')
    const project = file ? parseProject(await file.text()) : null
    const nextSeed = project?.seed ?? (grown ? atlas.seed : seed.value.trim())
    const expansions = project?.expansions ?? grown ?? []
    const same = nextSeed === atlas.seed && String(expansions) === String(atlas.expansions ?? [])
    const world = same ? atlas : await generate(nextSeed, expansions)
    if (
      project &&
      (world.checksum !== project.checksum || world.placementChecksum !== project.placementChecksum)
    )
      throw Error('The world was built with a different blueprint. Draft unchanged.')
    // Growing west or north moves the map's corner, so placed assets move with the land.
    const [dx, dy] = world.origin ?? [0, 0]
    const moved = items.value.map((p) => ({
      ...p,
      x: +(p.x + worldOrigin[0] - dx).toFixed(2),
      y: +(p.y + worldOrigin[1] - dy).toFixed(2),
    }))
    const scenery = project?.scenery ?? moved
    if (world === atlas) {
      seed.value = atlas.seed
      commit(scenery, -1)
      return
    }
    sessionStorage.setItem('atlas-editor', saveDraft(world, scenery))
    location.reload()
  } catch (error) {
    status.value = error instanceof Error ? error.message : 'Could not open world'
  } finally {
    busy.value = false
  }
}
watch(items, (next) => {
  scene?.setScenery(next)
  try {
    sessionStorage.setItem('atlas-editor', saveDraft(atlas, next))
    draftStatus.value = 'Saved in this tab'
  } catch (error) {
    console.error('Failed to store atlas draft', error)
    draftStatus.value = 'Draft unsaved · Export before closing'
  }
})
onMounted(() => {
  try {
    scene = new TerrainScene(viewport.value!, sampleDataset, {
      editCapacity: limit,
      onHover: (info) => {
        hover.value = info
      },
    })
    scene.updateReveal({ knownPlaces: atlas.places, revealedRoads: atlas.roads, clearAll: true })
    validate.value = createValidator(scene.generatedStructures())
  } catch (error) {
    status.value = String(error)
  }
})
onBeforeUnmount(() => scene?.dispose())
</script>

<template>
  <main
    :inert="busy"
    class="flex h-dvh min-h-[540px] flex-col overflow-auto bg-surface-canvas font-mono text-sm text-foreground"
    @keydown.esc="select()"
  >
    <header class="flex flex-wrap items-center gap-3 border-b border-border bg-surface px-5 py-3">
      <svg
        class="text-theme-primary"
        width="35"
        height="35"
        viewBox="0 0 36 36"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        aria-hidden="true"
      >
        <path d="M2 22 18 31 34 22M2 16 18 25 34 16M2 10 18 19 34 10 18 2Z" />
      </svg>
      <h1 class="text-lg font-bold uppercase tracking-wider text-theme-primary">World editor</h1>
      <span class="mr-auto text-xs text-muted-foreground"
        >{{ atlas.seed }} · {{ draftStatus }}</span
      >
      <Button
        variant="ghost"
        :disabled="!step"
        @click="
          select();
          step--
        "
        >↶ Undo</Button
      >
      <Button
        variant="ghost"
        :disabled="step === history.length - 1"
        @click="
          select();
          step++
        "
        >↷ Redo</Button
      >
      <Button variant="outline" @click="openWorld()">Open world</Button>
      <Button :disabled="errors.some(Boolean) || !validate" @click="save">Export world ↓</Button>
    </header>
    <div
      class="grid min-h-0 flex-1 grid-cols-[12rem_minmax(320px,1fr)_15rem] xl:grid-cols-[15rem_1fr_17rem]"
    >
      <aside class="overflow-y-auto border-r border-border bg-surface p-3">
        <h2 class="mb-3 text-xs font-bold uppercase tracking-widest text-muted-foreground">
          Asset library
        </h2>
        <Button
          type="button"
          variant="ghost"
          v-for="(src, kind) in artwork"
          :key="kind"
          class="mb-1 flex h-auto w-full justify-start whitespace-normal items-center gap-3 rounded border border-transparent p-1 text-left hover:bg-surface-hover aria-pressed:border-theme-primary aria-pressed:text-theme-primary"
          :aria-pressed="tool === kind"
          @click="
            select();
            tool = kind
          "
        >
          <img :src="src" alt="" class="h-10 w-14 rounded-sm object-cover" />{{ palette[kind] }}
        </Button>
        <div class="my-3 border-t border-border"></div>
        <template v-for="(name, kind) in palette" :key="kind">
          <Button
            type="button"
            variant="ghost"
            v-if="!(kind in artwork)"
            class="flex h-auto w-full justify-start gap-2 rounded px-2 py-1.5 hover:bg-surface-hover aria-pressed:bg-theme-secondary aria-pressed:text-theme-primary"
            :aria-pressed="tool === kind"
            @click="
              select();
              tool = kind
            "
          >
            <span class="text-theme-primary">+</span>{{ name }}
          </Button>
        </template>
      </aside>
      <section class="relative flex min-h-0 flex-col bg-surface-sunken">
        <div
          class="flex flex-wrap items-center gap-2 border-b border-border bg-surface-sunken px-3 py-2 text-xs"
        >
          <Button size="xs" variant="outline" @click="scene?.resetView()">Orbit</Button>
          <Button size="xs" variant="outline" @click="scene?.resetView(true)">Top view</Button>
          <Button
            v-for="(visible, layer) in layers"
            :key="layer"
            size="xs"
            :variant="visible ? 'default' : 'outline'"
            :aria-pressed="visible"
            class="capitalize"
            @click="
              layers[layer] = !visible;
              scene?.setLayerVisibility(layer, !visible)
            "
            >{{ layer }}</Button
          >
        </div>
        <div
          ref="viewport"
          class="min-h-0 flex-1 [&_canvas]:h-full [&_canvas]:w-full"
          :class="{ 'cursor-crosshair': tool || moving }"
          @pointerdown="start = [$event.clientX, $event.clientY]"
          @pointerup="place"
        ></div>
        <div
          class="flex min-h-10 items-center justify-between gap-2 border-t border-border bg-surface-sunken px-3 text-xs"
        >
          <span
            role="status"
            :class="status || issueAtTarget ? 'text-warning' : 'text-foreground'"
            >{{ status || issueAtTarget || hint }}</span
          >
          <Button v-if="tool || moving || status" variant="ghost" size="xs" @click="select()"
            >Cancel</Button
          >
          <span v-if="hover" class="whitespace-nowrap text-theme-primary"
            >{{ hover.water ? 'water' : hover.biome }} · {{ hover.x.toFixed(1) }} /
            {{ hover.y.toFixed(1) }}</span
          >
        </div>
      </section>
      <aside class="overflow-y-auto border-l border-border bg-surface p-4">
        <form @submit.prevent="load()">
          <label class="text-xs uppercase tracking-widest text-muted-foreground"
            >World seed
            <Input
              v-model="seed"
              required
              maxlength="64"
              pattern="[A-Za-z0-9_.\-]+"
              class="mt-2 w-full rounded border border-theme-primary/50 bg-surface-sunken p-2 text-sm text-foreground"
            />
          </label>
          <Button
            variant="outline"
            class="mt-2 w-full"
            type="submit"
            :disabled="seed === atlas.seed"
            >Generate terrain</Button
          >
          <p class="mt-2 text-xs text-muted-foreground">
            {{ worldSize.toFixed(0) }} × {{ worldSize.toFixed(0) }} units ·
            {{
              (
                (100 * atlas.stats.waterCells) /
                (atlas.stats.waterCells + atlas.stats.landCells)
              ).toFixed(1)
            }}% water
          </p>
        </form>
        <WorldGrowth
          :chunks="atlas.chunks"
          :expansions="atlas.expansions"
          @change="load(undefined, $event)"
        />
        <section class="my-5 border-y border-border py-4">
          <h2 class="mb-3 text-xs uppercase tracking-widest text-muted-foreground">Inspector</h2>
          <template v-if="preview">
            <h3 class="font-bold text-theme-primary">{{ palette[preview.kind] }}</h3>
            <template v-if="current">
              <p class="my-2 text-xs">X {{ current.x }}　Y {{ current.y }}</p>
              <label class="flex justify-between"
                >Rotation <span>{{ Math.round((current.rotation * 180) / Math.PI) }}°</span></label
              >
              <Slider
                :key="'r' + current.rotation + status"
                aria-label="Rotation"
                :max="360"
                :step="15"
                :default-value="[Math.round((current.rotation * 180) / Math.PI)]"
                @value-commit="change({ rotation: ($event[0] * Math.PI) / 180 })"
              />
              <label class="flex justify-between">Scale <span>{{ current.scale }}×</span></label>
              <Slider
                :key="'s' + current.scale + status"
                aria-label="Scale"
                :min="0.5"
                :max="2"
                :step="0.1"
                :default-value="[current.scale]"
                @value-commit="change({ scale: $event[0] })"
              />
              <div class="mt-2 flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  @click="
                    moving = true;
                    status = ''
                  "
                  >Move</Button
                >
                <Button size="sm" variant="ghost" @click="scene?.focusOn(current.x, current.y, 10)"
                  >Focus</Button
                >
                <Button
                  size="sm"
                  variant="ghost"
                  class="text-danger"
                  @click="
                    commit(
                      items.filter((i) => i !== current),
                      -1
                    )
                  "
                  >Delete</Button
                >
              </div>
            </template>
            <p v-else class="mt-2 text-xs">
              Click clear ground to place. Choose a spot away from water, roads and structures.
            </p>
          </template>
          <p v-else class="text-sm text-muted-foreground">
            Choose an asset on the left or select an object you placed.
          </p>
        </section>
        <h2
          class="mb-3 flex justify-between text-xs uppercase tracking-widest text-muted-foreground"
        >
          Placed assets <span>{{ items.length }} / {{ limit }}</span>
        </h2>
        <p v-if="errors.some(Boolean)" class="mb-2 text-warning">
          Move or delete conflicting assets before export.
        </p>
        <Button
          type="button"
          variant="ghost"
          v-for="(p, i) in items"
          :key="i"
          :aria-pressed="selected === i"
          class="block h-auto w-full whitespace-normal rounded px-2 py-2 text-left hover:bg-surface-hover aria-pressed:bg-theme-secondary aria-pressed:text-theme-primary"
          @click="
            select(i);
            scene?.focusOn(p.x, p.y, 14)
          "
        >
          {{ i + 1 }} · {{ palette[p.kind] }}
          <span class="block text-xs text-warning">{{ errors[i] }}</span>
        </Button>
      </aside>
    </div>
  </main>
  <div
    v-if="busy"
    class="fixed inset-0 grid place-items-center bg-surface-canvas/90 text-theme-primary"
    role="status"
  >
    Preparing terrain… This can take about 30 seconds.
  </div>
</template>
