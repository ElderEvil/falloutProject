<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/core/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/core/components/ui/dialog'
import { useEquipmentStore } from '@/modules/combat/stores/equipment'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useStorageStore } from '../stores/storage'
import type { GearPlanRow } from '../services/storageService'

const props = defineProps<{
  rows: GearPlanRow[]
  weapon: boolean
  vaultId: string
  disabled: boolean
}>()
const equipment = useEquipmentStore()
const storage = useStorageStore()
const auth = useAuthStore()
const selectedId = ref<string | null>(null)
const busy = ref(false)
const selected = computed(() => props.rows.find((row) => row.item_id === selectedId.value))
watch([() => props.vaultId, () => auth.sessionGeneration], () => {
  selectedId.value = null
})
// A background refresh may reallocate the same copy to a different dweller.
watch(
  () => props.rows,
  (rows, previous) => {
    const old = previous.find((row) => row.item_id === selectedId.value)
    const next = rows.find((row) => row.item_id === selectedId.value)
    if (old && (!next || old.dweller_id !== next.dweller_id || old.gain_label !== next.gain_label))
      selectedId.value = null
  }
)

async function equip() {
  const row = selected.value
  if (!row || busy.value || props.disabled || storage.vaultId !== props.vaultId) return
  const vault = props.vaultId
  const session = auth.sessionGeneration
  busy.value = true
  try {
    const apply = props.weapon ? equipment.equipWeapon : equipment.equipOutfit
    await apply(row.dweller_id, row.item_id)
    // The item may already have moved even if the request failed.
    if (storage.vaultId === vault && session === auth.sessionGeneration) {
      selectedId.value = null
      await storage.refreshAfterEquip(vault)
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div
    v-if="rows.length"
    class="flex min-w-0 items-center gap-2 rounded-md bg-theme-primary/5 px-2 py-1.5 text-xs"
  >
    <div class="min-w-0 flex-1">
      <div class="flex items-baseline gap-2">
        <span class="truncate">{{ rows[0].dweller_name }}</span>
        <span v-if="rows.length > 1" class="shrink-0 text-theme-primary/70"
          >+{{ rows.length - 1 }} more</span
        >
      </div>
      <span class="font-bold">{{ rows[0].gain_label }}</span>
    </div>
    <Button
      size="sm"
      aria-haspopup="dialog"
      :disabled="busy || disabled"
      @click="selectedId = rows[0].item_id"
      >Equip</Button
    >
  </div>
  <Dialog v-if="selected" open @update:open="!$event && (selectedId = null)">
    <DialogContent class="max-h-[90dvh] overflow-y-auto font-mono">
      <DialogHeader>
        <DialogTitle class="pr-6 leading-snug">Equip {{ selected.item_name }}</DialogTitle>
        <DialogDescription
          >Choose one dweller. Any gear replaced goes back into storage.</DialogDescription
        >
      </DialogHeader>
      <div class="grid max-h-[45dvh] grid-cols-1 gap-2 overflow-y-auto p-1">
        <Button
          v-for="row in rows"
          :key="row.item_id"
          variant="outline"
          class="h-auto min-w-0 justify-between py-3 text-left whitespace-normal"
          :class="row === selected && 'border-theme-primary bg-theme-primary/10'"
          :aria-pressed="row === selected"
          :disabled="busy"
          @click="selectedId = row.item_id"
        >
          <span class="min-w-0 break-words">
            <span v-if="row === selected" aria-hidden="true">✓ </span>{{ row.dweller_name }}
            <span class="block text-xs">
              Lv {{ row.dweller_level }}
              <template v-if="'room_name' in row && row.room_name">
                · {{ row.room_name
                }}<template v-if="row.room_tier"> T{{ row.room_tier }}</template></template
              >
            </span>
          </span>
          <span class="shrink-0 font-bold text-theme-primary">{{ row.gain_label }}</span>
        </Button>
      </div>
      <DialogFooter>
        <Button variant="outline" :disabled="busy" @click="selectedId = null">Cancel</Button>
        <Button :disabled="busy || disabled" @click="equip">{{
          busy ? 'Equipping…' : 'Equip'
        }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
