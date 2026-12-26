<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import DwellerListRow from '@/modules/dwellers/components/DwellerListRow.vue'
import {
  getAbilityConfig,
  getDwellerDisplayName,
  isApprentice,
  orderRoomDwellers,
  type DwellerShort,
  type SpecialKey,
} from '@/modules/dwellers/models/dweller'
import type { Room } from '../models/room'
import ApprenticeNote from './ApprenticeNote.vue'

/** Everyone posted to a room, the same list for every room. */
const props = defineProps<{
  room: Room
  dwellers: DwellerShort[]
  capacity: number
  /** What the room calls them: worker, trainee, resident, guard. */
  noun: string
  takesApprentice: boolean
}>()
const emit = defineEmits<{
  view: [dwellerId: string]
  unassign: [dwellerId: string]
  assign: [kind: 'worker' | 'apprentice']
}>()

const ordered = computed(() => orderRoomDwellers(props.dwellers))
const apprentice = computed(() => props.dwellers.find(isApprentice))
const free = computed(
  () => props.capacity - props.dwellers.filter((dweller) => !isApprentice(dweller)).length
)
const ability = computed(() => getAbilityConfig(props.room.ability))
const stat = (dweller: DwellerShort) => dweller[props.room.ability?.toLowerCase() as SpecialKey]
</script>

<template>
  <div class="flex flex-col gap-2">
    <ul v-if="ordered.length" class="flex flex-col gap-2">
      <DwellerListRow
        v-for="dweller in ordered"
        :key="dweller.id"
        :dweller="dweller"
        dense
        show-identity
        @activate="emit('view', $event)"
      >
        <template #middle>
          <span v-if="ability" class="flex items-center gap-1 text-xs text-theme-primary">
            <Icon :icon="ability.icon" class="size-4 shrink-0" aria-hidden="true" />
            {{ ability.label }} <strong>{{ stat(dweller) }}</strong>
          </span>
          <span v-if="isApprentice(dweller)" class="text-xs text-muted-foreground">Apprentice</span>
        </template>
        <template #actions>
          <!-- The row opens the person on the same keys. -->
          <span @keydown.enter.stop @keydown.space.stop>
            <Button
              size="icon-sm"
              variant="ghost"
              class="text-danger"
              :aria-label="`Remove ${getDwellerDisplayName(dweller)} from ${room.name}`"
              title="Remove from this room"
              @click.stop="emit('unassign', dweller.id)"
              ><Icon icon="mdi:account-minus-outline"
            /></Button>
          </span>
        </template>
      </DwellerListRow>
    </ul>
    <p v-else class="text-sm text-muted-foreground">Nobody is here yet.</p>
    <div v-if="free > 0 || (takesApprentice && !apprentice)" class="flex flex-wrap gap-2">
      <Button v-if="free > 0" size="sm" variant="outline" @click="emit('assign', 'worker')">
        <Icon icon="mdi:plus" />
        Add a {{ noun }} · {{ free }} free
      </Button>
      <Button
        v-if="takesApprentice && !apprentice"
        size="sm"
        variant="outline"
        @click="emit('assign', 'apprentice')"
      >
        <Icon icon="mdi:school-outline" />
        Add an apprentice
      </Button>
    </div>
    <ApprenticeNote
      v-if="takesApprentice"
      :ability="room.ability"
      :room-tier="room.tier"
      :apprentice="apprentice"
    />
  </div>
</template>
