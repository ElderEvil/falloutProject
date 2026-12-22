<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { Progress } from '@/core/components/ui/progress'
import { getStaticImageUrl } from '@/core/utils/image'
import type { CollectibleSetProgressRead, WastelandLocationWithDwellers } from '../models/map'
import { isKnownLocation } from '../utils/visibility'

const props = defineProps<{
  sets: CollectibleSetProgressRead[]
  locations: WastelandLocationWithDwellers[]
}>()
defineEmits<{ locate: [location: WastelandLocationWithDwellers] }>()

const shelves = computed(() => {
  const sites = new Map(props.locations.filter(isKnownLocation).map((site) => [site.id, site]))
  return props.sets.map((set) => ({
    ...set,
    items: (set.items ?? []).map((item) => ({
      ...item,
      site: !item.found && item.location_id ? sites.get(item.location_id) : undefined,
    })),
  }))
})

const percent = (set: CollectibleSetProgressRead): number =>
  set.required > 0 ? Math.min(100, Math.round((set.held / set.required) * 100)) : 0
</script>

<template>
  <section class="space-y-2 p-3 text-xs text-theme-primary" aria-label="Collectible sets">
    <details
      v-for="set in shelves"
      :key="set.set"
      :open="set.set === 'bobbleheads'"
      class="collectible-set group rounded border border-theme-primary/25 bg-surface-sunken"
    >
      <summary class="cursor-pointer list-none p-3 hover:bg-theme-primary/5">
        <span class="flex items-center gap-2">
          <Icon icon="mdi:chevron-right" class="size-4 transition-transform group-open:rotate-90" />
          <span class="font-semibold">{{ set.name }}</span>
          <span class="ml-auto tabular-nums">{{ set.held }} / {{ set.required }}</span>
        </span>
        <Progress
          class="my-2"
          size="xs"
          :model-value="percent(set)"
          :label="`${set.name} set progress`"
        />
        <span class="block capitalize text-theme-primary/75">{{
          set.set.replaceAll('_', ' ')
        }}</span>
        <span v-if="set.active" class="set-active mr-1 font-bold">Bonus active</span>
        <span v-else-if="set.bonus_label" class="mr-1 text-theme-primary/75">Complete for</span>
        <span>{{ set.bonus_label }}</span>
      </summary>
      <ul class="divide-y divide-theme-primary/10 border-t border-theme-primary/20">
        <li v-for="item in set.items" :key="item.key" class="flex items-center gap-2 px-2 py-2">
          <img
            :src="getStaticImageUrl(`static/${item.image}`)!"
            alt=""
            loading="lazy"
            class="size-11 shrink-0 object-contain"
            :class="!item.found && !item.site && 'opacity-50 grayscale'"
          />
          <div class="min-w-0">
            <p class="font-semibold">{{ item.name }}</p>
            <span v-if="item.found" class="inline-flex items-center gap-1">
              <Icon icon="mdi:check-circle" class="size-3.5" /> Found
            </span>
            <Button
              v-else-if="item.site"
              variant="link"
              size="sm"
              class="h-auto min-h-8 max-w-full justify-start gap-1 px-0 py-1 text-left text-xs whitespace-normal underline"
              @click="$emit('locate', item.site)"
            >
              <Icon icon="mdi:map-marker" class="size-4 shrink-0" /> {{ item.site.name }}
            </Button>
            <span v-else class="text-theme-primary/65">Location unknown</span>
          </div>
        </li>
      </ul>
    </details>
  </section>
</template>
