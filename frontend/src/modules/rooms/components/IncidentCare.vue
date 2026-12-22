<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore, invalidateVaultProjections } from '@/modules/vault/stores/vault'
import { useDwellerMedicalStore } from '@/modules/dwellers/stores/dwellerMedical'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import {
  canUseRadaway,
  getDwellerDisplayName,
  NEEDS_CARE_HEALTH_PERCENT,
  isSeverelyIrradiated,
  isMature,
  type DwellerShort,
} from '@/modules/dwellers/models/dweller'
import type { MedicalSupply } from '@/modules/dwellers/api/medical'

const props = defineProps<{
  roomId: string
  vaultId: string
  target: DwellerShort
  ceiling: number
}>()
const auth = useAuthStore()
const busy = ref<MedicalSupply | null>(null)
let mounted = true
onBeforeUnmount(() => {
  mounted = false
})
const needsRadaway = (d: Pick<DwellerShort, 'radiation' | 'max_health' | 'visual_attributes'>) =>
  isSeverelyIrradiated(d.radiation, d.max_health) && canUseRadaway(d)
const needsStimpak = computed(
  () => props.target.health < (props.ceiling * NEEDS_CARE_HEALTH_PERCENT) / 100
)
const eligible = computed(
  () =>
    props.target.room_id === props.roomId &&
    isMature(props.target) &&
    props.target.health > 0 &&
    props.target.status !== 'dead'
)
const name = computed(() => getDwellerDisplayName(props.target))

async function treat(supply: MedicalSupply) {
  const target = props.target
  if (!eligible.value || busy.value || !auth.token) return
  const vault = useVaultStore()
  const medical = useDwellerMedicalStore()
  const session = auth.sessionGeneration
  const vaultId = props.vaultId
  const sameVault = () => session === auth.sessionGeneration && vault.activeVaultId === vaultId
  const current = () =>
    sameVault() &&
    props.vaultId === vaultId &&
    mounted &&
    eligible.value &&
    props.target.id === target.id
  if (!current()) return
  busy.value = supply
  try {
    // Stimpaks already draw directly from storage. RadAway must be carried.
    if (supply === 'radaway') {
      const filter = useDwellerFilterStore()
      const detail = await filter.fetchDwellerDetails(target.id, true)
      if (!current() || !detail || detail.room_id !== props.roomId || !needsRadaway(detail)) return
      if (!detail.radaway) {
        const issued = await medical.issueMedicalSupply(vaultId, target.id, supply)
        if (!issued || !sameVault()) return
        // The transfer can finish after the modal closes. Only consumption needs a live target.
        const cached = filter.detailedDwellers[target.id]
        if (cached) cached.radaway = issued.dweller_radaways
        void invalidateVaultProjections(vaultId)
        if (!current()) return
      }
      await medical.useRadaway(target.id)
    } else if (await medical.useStimpack(target.id)) {
      if (sameVault()) void invalidateVaultProjections(vaultId)
    }
  } finally {
    busy.value = null
  }
}
</script>
<template>
  <div
    v-if="eligible && (needsStimpak || needsRadaway(target))"
    class="absolute bottom-full z-20 mb-1 flex gap-1"
  >
    <Button
      v-if="needsStimpak"
      variant="outline"
      size="icon-xs"
      class="rounded-full border-danger bg-black/90 text-danger shadow-md hover:bg-danger hover:text-black"
      :aria-label="`Use Stimpak on ${name}`"
      :title="`Stimpak · ${name} · ${target.health}/${ceiling} HP`"
      :disabled="!!busy"
      @click="treat('stimpack')"
    >
      <Icon
        :icon="busy === 'stimpack' ? 'mdi:loading' : 'mdi:medical-bag'"
        class="size-4"
        :class="{ 'animate-spin': busy === 'stimpack' }"
      />
    </Button>
    <Button
      v-if="needsRadaway(target)"
      variant="outline"
      size="icon-xs"
      class="rounded-full border-warning bg-black/90 text-warning shadow-md hover:bg-warning hover:text-black"
      :aria-label="`Use RadAway on ${name}`"
      :title="`RadAway · ${name} · ${target.radiation} RAD`"
      :disabled="!!busy"
      @click="treat('radaway')"
    >
      <Icon
        :icon="busy === 'radaway' ? 'mdi:loading' : 'mdi:radioactive'"
        class="size-4"
        :class="{ 'animate-spin': busy === 'radaway' }"
      />
    </Button>
  </div>
</template>
