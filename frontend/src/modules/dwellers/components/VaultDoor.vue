<script setup lang="ts">
import { computed } from 'vue'
import { vaultPet, vaultPetHeight } from '@/modules/pets/models/pet'
import VaultActor from './VaultActor.vue'
import { getDwellerFigureScale, type DwellerShort } from '../models/dweller'
import DwellerFigure from './DwellerFigure.vue'

const props = defineProps<{ explorers: DwellerShort[] }>()
const travellers = computed(() =>
  props.explorers.map((d) => ({ d, pet: d.pet && vaultPet(d.pet) }))
)
</script>

<template>
  <div class="min-h-14">
    <div
      v-bind="{ 'data-vault-door': '' }"
      class="pointer-events-none absolute bottom-[5px] left-0 h-[75%] aspect-[1/2] rounded-full bg-surface-sunken"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 40 40"
        class="size-full text-theme-primary"
        fill="var(--color-surface-sunken)"
        stroke="currentColor"
      >
        <g transform="translate(20 20)">
          <rect
            v-for="n in 6"
            :key="n"
            x="-3"
            y="-19"
            width="6"
            height="38"
            :transform="`rotate(${n * 30})`"
          />
          <circle r="16" />
          <circle r="12" />
          <path d="M-12 0H12M0 -12V12" />
          <circle r="5" />
        </g>
      </svg>
    </div>
    <!-- Stage returning explorers and unassigned departures at the door. -->
    <div
      v-for="{ d, pet } in travellers"
      :key="d.id"
      v-bind="{ 'data-explorer': d.id }"
      :style="{
        '--figure-scale': getDwellerFigureScale(d),
        '--pet-width': pet ? `${vaultPetHeight(pet.species) * 200}%` : undefined,
      }"
      class="invisible absolute bottom-[7.25%] left-0 h-[calc(var(--adult-height)*var(--figure-scale))] aspect-[1/2]"
      aria-hidden="true"
    >
      <div class="dweller-figure relative size-full">
        <DwellerFigure
          :resident="d"
          :thumbnail-url="d.thumbnail_url"
          alt=""
          class="size-full"
          full-figure
          image-class="size-full"
          fallback-class="size-10 text-theme-primary"
        />
        <VaultActor v-if="pet" :model="pet" />
      </div>
    </div>
    <slot />
  </div>
</template>
