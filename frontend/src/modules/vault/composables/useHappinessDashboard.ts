import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue'
import { useRoute } from 'vue-router'
import { useVaultStore } from '../stores/vault'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import {
  isSeverelyIrradiated,
  needsCare,
  type DwellerShort,
} from '@/modules/dwellers/models/dweller'
import {
  happinessService,
  type DwellerHappinessDistribution,
} from '@/modules/dwellers/services/happinessService'

/** Under 30% of capacity is what the overview has always called a low resource. */
const LOW_RESOURCE_RATIO = 0.3

export interface UseHappinessDashboardOptions {
  /** The population the dashboard counts: the living roster in one view, the fetched roster in the other. */
  dwellers: MaybeRefOrGetter<DwellerShort[]>
  /** Pre-derived distribution; the dwellers view keeps one with a stable identity across game ticks. */
  distribution?: MaybeRefOrGetter<DwellerHappinessDistribution>
}

/**
 * Route-aware happiness dashboard for a vault page: the vault's own numbers plus
 * the counts the dashboard and its summary issues read off the current roster.
 * Data stays `null` until the vault is loaded, so callers keep their skeleton
 * and error branches.
 */
export function useHappinessDashboard(options: UseHappinessDashboardOptions) {
  const route = useRoute()
  const vaultStore = useVaultStore()
  const incidentStore = useIncidentStore()
  const authStore = useAuthStore()
  const { medical: dwellerMedicalStore } = useDwellerStore()

  const vaultId = computed(() => route.params.id as string)
  const currentVault = computed(() =>
    vaultId.value ? vaultStore.loadedVaults[vaultId.value] : null
  )
  const dwellers = computed(() => toValue(options.dwellers))
  const distribution = computed(() =>
    options.distribution
      ? toValue(options.distribution)
      : happinessService.calculateDistribution(dwellers.value)
  )

  const happinessDashboardData = computed(() => {
    const vault = currentVault.value
    if (!vault) return null

    const population = dwellers.value
    const lowResourceCount = [
      vault.power / vault.power_max,
      vault.food / vault.food_max,
      vault.water / vault.water_max,
    ].filter((ratio) => ratio < LOW_RESOURCE_RATIO).length

    return {
      vaultHappiness: vault.happiness || 0,
      dwellerCount: vault.dweller_count || 0,
      distribution: distribution.value,
      idleDwellerCount: population.filter((dweller) => dweller.status === 'idle').length,
      activeIncidentCount: incidentStore.activeIncidents.length,
      lowResourceCount,
      radioHappinessMode: vault.radio_mode === 'happiness',
      irradiatedDwellerCount: population.filter((dweller) => dweller.radiation > 0).length,
      severelyIrradiatedDwellerCount: population.filter((dweller) =>
        isSeverelyIrradiated(dweller.radiation, dweller.max_health)
      ).length,
      // Union of the hurt (health below the radiation-reduced ceiling) and the irradiated.
      careDwellerCount: population.filter(needsCare).length,
    }
  })

  const treatingDwellers = ref(false)

  async function handleTreatIrradiated(): Promise<void> {
    if (!vaultId.value || !authStore.token || treatingDwellers.value) return

    treatingDwellers.value = true
    try {
      await dwellerMedicalStore.distributeRecoverySupplies(vaultId.value)
    } finally {
      treatingDwellers.value = false
    }
  }

  return {
    vaultId,
    currentVault,
    distribution,
    happinessDashboardData,
    treatingDwellers,
    handleTreatIrradiated,
  }
}
