<script setup lang="ts">
import { computed } from 'vue'
import { getRosterPortraitProps, type DwellerShort } from '@/modules/dwellers/models/dweller'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import DwellerGenderBadge from '@/modules/dwellers/components/DwellerGenderBadge.vue'
import DwellerRaceBadge from '@/modules/dwellers/components/DwellerRaceBadge.vue'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'

const props = defineProps<{ dweller: DwellerShort; roomName?: string }>()
const emit = defineEmits<{ select: [dwellerId: string] }>()

const fullName = computed(() =>
  `${props.dweller.first_name} ${props.dweller.last_name ?? ''}`.trim()
)
</script>

<template>
  <button
    type="button"
    :aria-label="`View ${fullName}`"
    class="group flex min-w-0 items-center gap-2 rounded text-left transition-colors hover:bg-surface-hover focus:outline-none focus:ring-2 focus:ring-theme-primary/50"
    @click="emit('select', dweller.id)"
  >
    <TooltipProvider :delay-duration="200">
      <Tooltip>
        <TooltipTrigger as-child>
          <span
            class="dweller-portrait-frame flex size-10 @[22rem]:size-14 @[29rem]:size-16 shrink-0 items-center justify-center overflow-hidden rounded"
          >
            <DwellerPortrait
              v-bind="getRosterPortraitProps(dweller)"
              :alt="fullName"
              image-class="h-full w-full object-cover"
              fallback-class="size-10 @[22rem]:size-14 @[29rem]:size-16 text-theme-primary/60"
            />
          </span>
        </TooltipTrigger>
        <TooltipContent
          >{{ fullName }} (Lv {{ dweller.level }})<template v-if="roomName">
            · {{ roomName }}</template
          ></TooltipContent
        >
      </Tooltip>
    </TooltipProvider>
    <span class="flex min-w-0 flex-1 flex-col items-start gap-1">
      <span class="block w-full truncate text-xs @[26rem]:text-sm font-bold text-theme-primary">{{
        fullName
      }}</span>
      <span class="flex w-full flex-wrap items-center gap-1">
        <DwellerRaceBadge :race="dweller.visual_attributes?.race ?? 'human'" show-label size="sm" />
        <DwellerGenderBadge :gender="dweller.gender" size="sm" />
      </span>
      <span class="flex w-full items-center gap-1 text-[0.65rem]">
        <span
          class="shrink-0 text-[0.65rem] font-bold text-theme-primary/65"
          :aria-label="`Charisma ${dweller.charisma}`"
          >C {{ dweller.charisma }}</span
        >
        <span v-if="roomName" class="truncate text-theme-primary/65">· {{ roomName }}</span>
      </span>
    </span>
  </button>
</template>
