<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import DwellerFigure from '@/modules/dwellers/components/DwellerFigure.vue'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import type { PetitionCase, PetitionOption } from '../../models/petition'

const props = defineProps<{
  petitionCase: PetitionCase
  /** The one who complains, and the one they complain about. */
  requester?: DwellerShort
  subject?: DwellerShort
  /** Waiting is already hurting the pair. */
  worsening: boolean
  caps: number
}>()
const emit = defineEmits<{ review: [option: PetitionOption] }>()

const nameOf = (dweller?: DwellerShort) => dweller?.first_name ?? 'Dweller'
const title = computed(() => `${nameOf(props.requester)} and ${nameOf(props.subject)}`)
</script>

<template>
  <section class="petition-panel flex flex-col gap-3" :aria-label="`Complaint: ${title}`">
    <div class="flex items-center gap-4">
      <DwellerFigure :resident="requester" :alt="nameOf(requester)" class="h-20 w-14 shrink-0" />
      <DwellerFigure
        :resident="subject"
        :alt="nameOf(subject)"
        facing="left"
        class="h-20 w-14 shrink-0"
      />
      <div>
        <h3 tabindex="-1" class="outline-none text-lg font-bold text-theme-primary">{{ title }}</h3>
        <p class="text-base">{{ petitionCase.quote }}</p>
        <p v-if="worsening" class="petition-worsening text-sm text-warning">
          Waiting is making things worse.
        </p>
      </div>
    </div>
    <ul class="grid gap-2 sm:grid-cols-2">
      <li v-for="option in petitionCase.options" :key="option.key">
        <Button
          variant="outline"
          class="petition-option h-full w-full flex-col items-stretch gap-1 whitespace-normal p-3 text-left font-normal"
          :disabled="caps < option.cost_caps"
          :aria-label="`Review ${option.label}: ${title}`"
          @click="emit('review', option)"
        >
          <span class="flex items-center justify-between text-base font-bold"
            >{{ option.label }}<Icon icon="mdi:chevron-right" class="size-5" :ariaHidden="true"
          /></span>
          <span class="text-sm" :class="{ 'text-warning': option.cost_caps }">{{
            caps < option.cost_caps
              ? `You need ${option.cost_caps} caps. You have ${caps}.`
              : option.cost_caps
                ? `${option.cost_caps} caps`
                : 'Free'
          }}</span>
          <span class="text-sm">{{
            option.cost_caps
              ? option.detail
              : `${nameOf(subject)} leaves the room and needs a new job.`
          }}</span>
        </Button>
      </li>
    </ul>
  </section>
</template>
