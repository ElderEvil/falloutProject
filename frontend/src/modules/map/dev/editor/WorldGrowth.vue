<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button } from '@/core/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core/components/ui/select'
import themes from '../../../../../../packages/terrain-atlas/src/terrain_atlas/data/themes.json'
import type { TerrainAtlas } from '../../terrain/contract'
import { chunkGrid, maxExpansions } from './world'

const { chunks, expansions = [] } = defineProps<{
  chunks?: TerrainAtlas['chunks']
  expansions?: string[]
}>()
const emit = defineEmits<{ change: [expansions: string[]] }>()

const theme = ref<string>('auto')
const grid = computed(() => chunkGrid(chunks))
const names = Object.fromEntries(themes.map(({ id, name }) => [id, name]))

function add(x: number, y: number) {
  emit('change', [...expansions, theme.value === 'auto' ? `${x},${y}` : `${x},${y}:${theme.value}`])
}
</script>

<template>
  <section class="mt-5 border-t border-border pt-4">
    <h2 class="mb-3 text-xs uppercase tracking-widest text-muted-foreground">Grow the map</h2>
    <Select :model-value="theme" @update:model-value="theme = String($event)">
      <SelectTrigger class="w-full" aria-label="Land type for the next chunk"
        ><SelectValue
      /></SelectTrigger>
      <SelectContent>
        <SelectItem value="auto">Match the neighbours</SelectItem>
        <SelectItem v-for="{ id, name } in themes" :key="id" :value="id">{{ name }}</SelectItem>
      </SelectContent>
    </Select>
    <div class="mt-3 flex flex-col gap-1">
      <div v-for="(row, index) in grid" :key="index" class="flex gap-1">
        <template v-for="cell in row" :key="`${cell.x},${cell.y}`">
          <Button
            v-if="cell.open"
            size="xs"
            variant="outline"
            class="aspect-square h-auto min-w-0 flex-1 border-dashed p-0"
            :disabled="expansions.length >= maxExpansions"
            :aria-label="`Add chunk at ${cell.x}, ${cell.y}`"
            @click="add(cell.x, cell.y)"
            >+</Button
          >
          <span
            v-else
            class="aspect-square min-w-0 flex-1 rounded"
            :class="
              cell.theme ? 'bg-theme-primary/50' : cell.filled ? 'bg-theme-primary/25' : 'opacity-0'
            "
            :title="cell.theme ? names[cell.theme] : cell.filled ? 'Original atlas' : undefined"
          ></span>
        </template>
      </div>
    </div>
    <Button
      variant="ghost"
      size="sm"
      class="mt-2 w-full"
      :disabled="!expansions.length"
      @click="emit('change', expansions.slice(0, -1))"
      >Remove last chunk</Button
    >
  </section>
</template>
