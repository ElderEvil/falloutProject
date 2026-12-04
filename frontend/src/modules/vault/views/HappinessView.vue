<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useVaultStore } from '../stores/vault'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { isSeverelyIrradiated } from '@/modules/dwellers/models/dweller'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useSidePanel } from '@/core/composables/useSidePanel'
import { useAsyncAction } from '@/core/composables/useAsyncAction'
import SidePanel from '@/core/components/common/SidePanel.vue'
import PageHeader from '@/core/components/common/PageHeader.vue'
import HappinessDashboard from '../components/HappinessDashboard.vue'
import { happinessService } from '@/modules/dwellers/services/happinessService'
import { useActivateRadio } from '../composables/useActivateRadio'
import { Button } from '@/core/components/ui/button'
import { Icon } from '@iconify/vue'

const { isCollapsed } = useSidePanel()
const route = useRoute()
const router = useRouter()
const vaultStore = useVaultStore()
const { filter: dwellerStore, medical: medicalStore } = useDwellerStore()
const incidentStore = useIncidentStore()
const authStore = useAuthStore()

const vaultId = computed(() => route.params.id as string)
const currentVault = computed(() => (vaultId.value ? vaultStore.loadedVaults[vaultId.value] : null))
const isInitialLoad = ref(true)
const errorMessage = ref<string | null>(null)
const { run: runLoadData, isLoading: isLoadingRequest } = useAsyncAction(
  async (currentVaultId: string, token: string) => {
    const session = authStore.sessionGeneration
    await vaultStore.revalidateVault(currentVaultId)
    // A session switch mid-load replaces this page's account; stop silently
    // instead of reporting a load failure for the old vault.
    if (session !== authStore.sessionGeneration) return true
    await dwellerStore.fetchDwellersByVault(currentVaultId)
    if (session !== authStore.sessionGeneration) return true
    await incidentStore.fetchIncidents(currentVaultId, token)
    return true
  },
  { context: 'Failed to load happiness data', showToast: false }
)
const isLoading = computed(() => isInitialLoad.value || isLoadingRequest.value)

const happinessDashboardData = computed(() => {
  if (!currentVault.value) return null

  const allDwellers = dwellerStore.dwellers
  const distribution = happinessService.calculateDistribution(allDwellers)
  const activeIncidents = incidentStore.activeIncidents

  // Count idle dwellers
  const idleDwellers = allDwellers.filter((d) => d.status === 'idle')

  // Count low resource types
  const lowResourceCount = [
    currentVault.value.power / currentVault.value.power_max < 0.3,
    currentVault.value.food / currentVault.value.food_max < 0.3,
    currentVault.value.water / currentVault.value.water_max < 0.3,
  ].filter(Boolean).length

  return {
    vaultHappiness: currentVault.value.happiness || 0,
    dwellerCount: currentVault.value.dweller_count || 0,
    distribution,
    idleDwellerCount: idleDwellers.length,
    activeIncidentCount: activeIncidents.length,
    lowResourceCount,
    radioHappinessMode: currentVault.value.radio_mode === 'happiness',
  }
})

const loadData = async () => {
  if (!vaultId.value || !authStore.token) {
    errorMessage.value = 'No vault ID or authentication token'
    isInitialLoad.value = false
    return
  }

  errorMessage.value = null
  const result = await runLoadData(vaultId.value, authStore.token)
  if (!result) {
    errorMessage.value = 'Failed to load vault happiness data'
  }
  isInitialLoad.value = false
}

const handleAssignIdle = () => {
  router.push(`/vault/${vaultId.value}/dwellers?filter=idle`)
}

const { isActivatingRadio, handleActivateRadio } = useActivateRadio(vaultId)

const handleViewLowHappiness = () => {
  router.push(`/vault/${vaultId.value}/dwellers?sortBy=happiness&order=asc`)
}

const severelyIrradiatedDwellerCount = computed(
  () => dwellerStore.dwellers.filter((d) => isSeverelyIrradiated(d.radiation, d.max_health)).length
)
const isTreatingDwellers = ref(false)

const handleTreatIrradiated = async () => {
  if (!vaultId.value || !authStore.token || isTreatingDwellers.value) return
  isTreatingDwellers.value = true
  try {
    await medicalStore.distributeRecoverySupplies(vaultId.value)
  } finally {
    isTreatingDwellers.value = false
  }
}

onMounted(() => {
  loadData()
})
</script>

<template>
  <div class="happiness-view">
    <!-- Side Panel -->
    <SidePanel />

    <!-- Main Content -->
    <div class="main-content" :class="{ collapsed: isCollapsed }">
      <div class="container mx-auto px-4 py-6">
        <PageHeader title="Vault Happiness" icon="mdi:emoticon-happy-outline" />

        <!-- Loading State -->
        <div v-if="isLoading" class="loading-state">
          <Icon icon="mdi:loading" class="loading-icon animate-spin" />
          <p class="loading-text">Loading happiness data...</p>
        </div>

        <!-- Error State -->
        <div v-else-if="errorMessage" class="error-state">
          <Icon icon="mdi:alert-circle" class="error-icon" />
          <h3 class="error-title">Error Loading Data</h3>
          <p class="error-message">{{ errorMessage }}</p>
          <Button
            variant="outline"
            class="mt-1 border-2 border-theme-primary bg-transparent uppercase hover:shadow-glow-md"
            @click="loadData"
          >
            <Icon icon="mdi:refresh" class="mr-2" />
            Retry
          </Button>
        </div>

        <!-- Dashboard -->
        <div v-else-if="happinessDashboardData" class="dashboard-container">
          <HappinessDashboard
            :vaultHappiness="happinessDashboardData.vaultHappiness"
            :dwellerCount="happinessDashboardData.dwellerCount"
            :distribution="happinessDashboardData.distribution"
            :idleDwellerCount="happinessDashboardData.idleDwellerCount"
            :activeIncidentCount="happinessDashboardData.activeIncidentCount"
            :lowResourceCount="happinessDashboardData.lowResourceCount"
            :radioHappinessMode="happinessDashboardData.radioHappinessMode"
            :severelyIrradiatedDwellerCount="severelyIrradiatedDwellerCount"
            :treatingDwellers="isTreatingDwellers"
            @assign-idle="handleAssignIdle"
            @activate-radio="handleActivateRadio"
            @view-low-happiness="handleViewLowHappiness"
            @treat-irradiated="handleTreatIrradiated"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.happiness-view {
  display: flex;
  min-height: 100vh;
  min-height: 100dvh;
  background: var(--color-terminal-background);
  color: var(--color-theme-primary);
  font-family: 'Courier New', monospace;
}

.main-content {
  flex: 1;
  margin-left: 240px; /* Width of expanded side panel */
  transition: margin-left 0.3s ease;
  font-weight: 700;
}

.main-content.collapsed {
  margin-left: 64px;
}

/* Short landscape keeps the compact icon rail, so reserve just its width. */
@media (min-width: 768px) and (max-height: 620px) {
  .main-content,
  .main-content.collapsed {
    margin-left: 64px;
  }
}

.container {
  max-width: 1200px;
}

/* Loading State */
.loading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 4rem;
  gap: 1rem;
}

.loading-icon {
  font-size: 4rem;
  color: var(--color-theme-primary);
  filter: drop-shadow(0 0 10px var(--color-theme-glow));
}

.loading-text {
  font-size: 1.25rem;
  color: var(--color-theme-primary);
}

/* Error State */
.error-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 4rem;
  background: color-mix(in srgb, var(--color-danger) 10%, transparent);
  border: 2px solid var(--color-danger);
  border-radius: 0.5rem;
  gap: 1rem;
}

.error-icon {
  font-size: 4rem;
  color: var(--color-danger);
}

.error-title {
  font-size: 1.5rem;
  font-weight: 700;
  color: var(--color-danger);
  text-transform: uppercase;
}

.error-message {
  color: var(--color-danger);
}

/* Dashboard */
.dashboard-container {
  max-height: calc(100vh - 200px);
  max-height: calc(100dvh - 200px);
  overflow-y: auto;
}

/* Responsive */
@media (max-width: 768px) {
  .dashboard-container {
    gap: 1.5rem;
  }
}
</style>
