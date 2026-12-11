<script setup lang="ts">
import { computed, defineAsyncComponent, inject, onMounted, onScopeDispose, ref } from 'vue'
import { useConfirmDialog, useMediaQuery } from '@vueuse/core'
import TerminalConfirmation from '@/core/components/common/TerminalConfirmation.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { MAX_USER_VAULTS, useVaultStore } from '../stores/vault'
import { useRouter } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import { Button } from '@/core/components/ui/button'
import { Progress } from '@/core/components/ui/progress'
import TerminalMetric from '@/core/components/common/TerminalMetric.vue'
import PageHeader from '@/core/components/common/PageHeader.vue'
import PageContentRail from '@/core/components/common/PageContentRail.vue'
import type { VaultNumberData } from '../schemas/vault'
import { formatDateTime } from '@/core/utils/format'
import { formatRelativeTime, parseUtcMs } from '@/core/utils/time'
import { useOnboardingState } from '@/core/composables/useOnboardingState'
import { useProfileStore } from '@/modules/profile/stores/profile'
import { isSetupComplete } from '@/modules/profile/models/setup'
import { useVisualEffects } from '@/core/composables/useVisualEffects'

const VaultCreationWizard = defineAsyncComponent(
  () => import('../components/VaultCreationWizard.vue')
)
const FirstRunSetupModal = defineAsyncComponent(
  () => import('@/modules/profile/components/FirstRunSetupModal.vue')
)

const authStore = useAuthStore()
const profileStore = useProfileStore()
const vaultStore = useVaultStore()
const router = useRouter()
const { patch: patchOnboarding } = useOnboardingState()
const { glowClass } = useVisualEffects()
const markCreatedVault = (id: string) => patchOnboarding(id, { created: true })

// Inject visual effects
const isFlickering = inject('isFlickering', ref(true))
// Landscape phones get a denser vault board: smaller records side by side.
const isCompactLayout = useMediaQuery('(min-width: 768px) and (max-height: 620px)')

const creationKey = ref(0)
const showCreation = ref(false)
const selectedVaultId = ref<string | null>(null)
const creatingVault = ref(false)
const deletingVault = ref<string | null>(null)
const loadingVaults = ref(true)
const vaultsReady = ref(false)

const sortedVaults = computed(() =>
  [...vaultStore.vaults].sort((a, b) => parseUtcMs(b.updated_at) - parseUtcMs(a.updated_at))
)

/** The server decides runtime state; the card only renders it. */
const vaultIsPaused = (vault: { runtime_state?: string }): boolean =>
  vault.runtime_state === 'paused'

const vaultRuntimeLabel = (vault: {
  runtime_state?: string
  paused_at?: string | null
}): string => {
  if (vault.runtime_state !== 'paused') return 'SYSTEMS ONLINE'
  return vault.paused_at ? `PAUSED ${formatRelativeTime(vault.paused_at).toUpperCase()}` : 'PAUSED'
}
const canCreateVault = computed(
  () => vaultsReady.value && sortedVaults.value.length < MAX_USER_VAULTS
)
const isCreationVisible = computed(
  () => canCreateVault.value && (!sortedVaults.value.length || showCreation.value)
)

const showFirstRunSetup = computed(
  () =>
    vaultsReady.value &&
    sortedVaults.value.length === 0 &&
    profileStore.hasProfile &&
    !isSetupComplete(profileStore.profile?.preferences)
)

const refreshVaults = async () => {
  loadingVaults.value = true
  vaultsReady.value = await vaultStore.fetchVaults()
  loadingVaults.value = false
}

const resourcePercentage = (current: number, maximum: number) =>
  maximum > 0 ? (current / maximum) * 100 : 0

const createVault = async ({ number, boosted, vaultMode, scenario }: VaultNumberData) => {
  if (!canCreateVault.value || creatingVault.value) return

  creatingVault.value = true
  try {
    const boostedStart = boosted && vaultMode !== 'survival'
    const createdId = await vaultStore.createVault(number, boostedStart, vaultMode, scenario)
    if (!createdId) return

    const expeditionTest = vaultStore.scenarioOptions.some(
      (option) => option.key === scenario && option.expedition
    )
    if (!boostedStart && !expeditionTest) markCreatedVault(createdId)
    creationKey.value++
    showCreation.value = false
    await loadVault(createdId)
  } finally {
    creatingVault.value = false
  }
}

const {
  isRevealed: showDeleteConfirmation,
  reveal: revealDelete,
  confirm: confirmDelete,
  cancel: cancelDeletion,
} = useConfirmDialog()
onScopeDispose(cancelDeletion)

const deleteVault = async (id: string) => {
  if (deletingVault.value || showDeleteConfirmation.value) return
  const token = authStore.token
  if (!token) return
  const { isCanceled } = await revealDelete()
  if (isCanceled || authStore.token !== token) return
  deletingVault.value = id
  try {
    await vaultStore.deleteVault(id)
    if (selectedVaultId.value === id) selectedVaultId.value = null
    await refreshVaults()
  } finally {
    deletingVault.value = null
  }
}

const selectVault = (id: string) => {
  selectedVaultId.value = id
}

const pausingVault = ref<string | null>(null)

/**
 * Pause or resume from the card. The store patches `runtime_state` from the authoritative
 * response, so the card flips without refetching the list; a refusal is already toasted
 * there, and the card keeps the state it had.
 */
const toggleVaultPause = async (vault: { id: string; runtime_state?: string }) => {
  if (pausingVault.value) return
  pausingVault.value = vault.id
  try {
    await (vaultIsPaused(vault)
      ? vaultStore.resumeVault(vault.id)
      : vaultStore.pauseVault(vault.id))
  } catch {
    // Reported by the store; nothing else to do here.
  } finally {
    pausingVault.value = null
  }
}

const loadVault = async (id: string) => {
  await router.push(`/vault/${id}`)
}

onMounted(async () => {
  if (!authStore.isAuthenticated) return
  await refreshVaults()
  if (authStore.token)
    await Promise.all([vaultStore.fetchScenarioOptions(), vaultStore.fetchReservedNumbers()])
})
</script>

<template>
  <div class="relative min-h-screen bg-terminal-background font-mono text-theme-primary">
    <PageContentRail width="narrow" class="flex flex-col items-center justify-center">
      <div class="flex w-full flex-col items-center" :class="{ flicker: isFlickering }">
        <PageHeader v-if="!isCompactLayout" title="Welcome to Fallout Project" centered />

        <Alert
          v-if="loadingVaults"
          class="w-full max-w-4xl border-theme-primary/30 bg-surface text-theme-primary"
        >
          Loading vault records...
        </Alert>
        <Alert
          v-else-if="!vaultsReady"
          class="w-full max-w-4xl border-danger/50 bg-danger/10 text-danger"
        >
          Could not load your vaults. New vault creation is unavailable until the list loads.
          <Button variant="outline" size="sm" class="mt-2 block" @click="refreshVaults"
            >Retry</Button
          >
        </Alert>
        <Alert
          v-else-if="sortedVaults.length > MAX_USER_VAULTS"
          class="mb-6 w-full max-w-4xl gap-y-1 border-warning/50 bg-warning/10 px-5 py-4 text-warning"
        >
          <Icon icon="mdi:alert-outline" :ariaHidden="true" class="size-5" />
          <AlertTitle class="font-bold text-warning">Vault limit exceeded</AlertTitle>
          <AlertDescription class="text-warning/90">
            You have {{ sortedVaults.length }} vaults. Delete excess vaults to return to the 3-vault
            limit. You can keep using your existing vaults.
          </AlertDescription>
        </Alert>

        <VaultCreationWizard
          v-if="isCreationVisible && !showFirstRunSetup"
          :key="creationKey"
          :creating="creatingVault"
          :scenarios="vaultStore.scenarioOptions"
          :reserved-numbers="vaultStore.reservedNumbers"
          class="order-3 mt-6"
          @create="createVault"
        />

        <div v-if="sortedVaults.length && !showCreation" class="order-1 w-full max-w-4xl">
          <h2
            class="font-bold text-theme-primary"
            :class="isCompactLayout ? 'mb-2 text-lg' : 'mb-4 text-2xl'"
          >
            Your Vaults
          </h2>
          <ul
            :class="
              isCompactLayout
                ? 'grid grid-cols-[repeat(auto-fit,minmax(22rem,1fr))] gap-3'
                : 'flex flex-col gap-4'
            "
          >
            <li
              v-for="vault in sortedVaults"
              :key="vault.id"
              @click="selectVault(vault.id)"
              class="vault-card cursor-pointer overflow-hidden rounded-lg border border-theme-primary/30 bg-surface shadow-md transition duration-200 hover:border-theme-primary hover:bg-surface-raised"
              :class="{
                'border-theme-primary bg-surface-raised shadow-glow-lg':
                  selectedVaultId === vault.id,
              }"
            >
              <div
                class="grid"
                :class="
                  isCompactLayout
                    ? 'grid-cols-1 gap-2 p-2'
                    : 'gap-4 p-4 md:grid-cols-[11.25rem_1fr]'
                "
              >
                <section
                  v-if="!isCompactLayout"
                  class="min-h-48 overflow-hidden rounded-md border border-theme-primary bg-surface-sunken p-4 md:min-h-0"
                  :aria-label="`Vault ${vault.number} terminal`"
                >
                  <p class="text-[0.65rem] font-bold tracking-[0.12em] text-theme-primary">
                    VAULT-TEC // OPERATIONS
                  </p>
                  <p
                    class="my-2 text-6xl font-bold leading-none tracking-[-0.08em] text-theme-primary"
                    :class="glowClass"
                  >
                    {{ vault.number }}
                  </p>
                  <div class="my-4 flex gap-1" aria-hidden="true">
                    <span class="h-1 w-full bg-theme-primary shadow-glow-sm"></span
                    ><span class="h-1 w-2/3 bg-theme-primary shadow-glow-sm"></span
                    ><span class="h-1 w-5/6 bg-theme-primary shadow-glow-sm"></span>
                  </div>
                  <p
                    class="flex items-center gap-1.5 text-[0.65rem] font-bold tracking-[0.08em]"
                    :class="vaultIsPaused(vault) ? 'text-warning' : 'text-theme-primary'"
                  >
                    <Icon :icon="vaultIsPaused(vault) ? 'mdi:pause-circle' : 'mdi:check-circle'" />
                    {{ vaultRuntimeLabel(vault) }}
                  </p>
                </section>

                <section class="min-w-0">
                  <header
                    class="flex items-start justify-between"
                    :class="isCompactLayout ? 'mb-2 gap-2' : 'mb-4 gap-4'"
                  >
                    <div>
                      <p
                        v-if="!isCompactLayout"
                        class="text-[0.65rem] font-bold tracking-[0.12em] text-theme-primary"
                      >
                        VAULT RECORD
                      </p>
                      <div class="flex flex-wrap items-center gap-2">
                        <h3
                          class="font-bold text-theme-primary"
                          :class="isCompactLayout ? 'text-base' : 'mt-1 text-xl'"
                        >
                          Vault {{ vault.number }}
                        </h3>
                        <span
                          v-if="isCompactLayout"
                          class="flex items-center gap-1 text-[0.55rem] font-bold tracking-[0.08em]"
                          :class="vaultIsPaused(vault) ? 'text-warning' : 'text-theme-primary'"
                        >
                          <Icon
                            :icon="vaultIsPaused(vault) ? 'mdi:pause-circle' : 'mdi:check-circle'"
                            class="h-3 w-3"
                          />
                          {{ vaultRuntimeLabel(vault) }}
                        </span>
                      </div>
                    </div>
                    <div class="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        variant="outline"
                        :size="isCompactLayout ? 'xs' : 'sm'"
                        class="shrink-0 font-bold tracking-[0.12em]"
                        :disabled="pausingVault === vault.id"
                        :aria-label="`${vaultIsPaused(vault) ? 'Resume' : 'Pause'} vault ${vault.number}`"
                        @click.stop="toggleVaultPause(vault)"
                      >
                        <Icon
                          :icon="vaultIsPaused(vault) ? 'mdi:play' : 'mdi:pause'"
                          class="mr-1 h-3.5 w-3.5"
                        />
                        {{ vaultIsPaused(vault) ? 'RESUME' : 'PAUSE' }}
                      </Button>
                      <p
                        class="text-right text-theme-primary/60"
                        :class="isCompactLayout ? 'text-[0.6rem]' : 'text-xs'"
                      >
                        Updated {{ formatDateTime(vault.updated_at) }}
                      </p>
                    </div>
                  </header>

                  <div
                    class="vault-metrics grid"
                    :class="
                      isCompactLayout ? 'grid-cols-4 gap-1' : 'grid-cols-2 gap-2 lg:grid-cols-4'
                    "
                  >
                    <TerminalMetric
                      icon="mdi:coins"
                      label="Caps"
                      :value="vault.bottle_caps"
                      compact
                    />
                    <TerminalMetric
                      icon="mdi:emoticon-happy-outline"
                      label="Happiness"
                      :value="`${vault.happiness}%`"
                      compact
                    />
                    <TerminalMetric
                      icon="mdi:office-building"
                      label="Rooms"
                      :value="vault.room_count"
                      compact
                    />
                    <TerminalMetric
                      icon="mdi:account-group"
                      label="Dwellers"
                      :value="vault.dweller_count"
                      compact
                    />
                  </div>

                  <div
                    class="vault-resources grid border-t border-theme-primary/20"
                    :class="
                      isCompactLayout
                        ? 'mt-2 grid-cols-3 gap-2 pt-2'
                        : 'mt-4 grid-cols-2 gap-3 pt-4 lg:grid-cols-3'
                    "
                  >
                    <div class="vault-resource grid gap-0.5">
                      <span><Icon icon="mdi:flash" /> Power</span
                      ><strong>{{ vault.power }} / {{ vault.power_max }}</strong>
                      <Progress
                        :model-value="resourcePercentage(vault.power, vault.power_max)"
                        class="h-1.5"
                      />
                    </div>
                    <div class="vault-resource grid gap-0.5">
                      <span><Icon icon="mdi:silverware" /> Food</span
                      ><strong>{{ vault.food }} / {{ vault.food_max }}</strong>
                      <Progress
                        :model-value="resourcePercentage(vault.food, vault.food_max)"
                        class="h-1.5"
                      />
                    </div>
                    <div class="vault-resource grid gap-0.5">
                      <span><Icon icon="mdi:water" /> Water</span
                      ><strong>{{ vault.water }} / {{ vault.water_max }}</strong>
                      <Progress
                        :model-value="resourcePercentage(vault.water, vault.water_max)"
                        class="h-1.5"
                      />
                    </div>
                  </div>
                </section>
              </div>

              <!-- Action Buttons -->
              <div
                class="flex items-center border-t border-theme-primary/20 max-sm:flex-col"
                :class="isCompactLayout ? 'gap-1 p-2' : 'gap-2 px-4 pb-4 pt-4'"
              >
                <Button
                  v-if="selectedVaultId !== vault.id"
                  variant="outline"
                  class="w-full"
                  :size="isCompactLayout ? 'sm' : 'default'"
                  @click.stop="selectVault(vault.id)"
                >
                  Select Vault
                </Button>
                <template v-else>
                  <Button
                    variant="default"
                    class="basis-3/4 border-2 border-theme-primary shadow-glow-sm hover:shadow-glow-md"
                    :size="isCompactLayout ? 'sm' : 'default'"
                    @click.stop="loadVault(vault.id)"
                  >
                    Load Vault
                  </Button>
                  <Button
                    variant="destructive"
                    class="basis-1/4 border-dashed border-danger/70 bg-transparent text-danger hover:bg-danger/10"
                    :size="isCompactLayout ? 'sm' : 'default'"
                    :disabled="deletingVault === vault.id"
                    @click.stop="deleteVault(vault.id)"
                  >
                    {{ deletingVault === vault.id ? 'Deleting...' : 'Delete Vault' }}
                  </Button>
                </template>
              </div>
            </li>
          </ul>
        </div>

        <div
          v-if="canCreateVault && sortedVaults.length"
          class="order-2"
          :class="isCompactLayout ? 'mt-3' : 'mt-6'"
        >
          <Button
            variant="ghost"
            size="sm"
            class="border-dashed border-theme-primary/60 bg-surface-raised px-4 shadow-glow-sm hover:bg-surface-hover hover:shadow-glow-md"
            :aria-expanded="isCreationVisible"
            :disabled="creatingVault"
            @click="showCreation = !showCreation"
          >
            <Icon :icon="isCreationVisible ? 'mdi:minus' : 'mdi:plus'" />
            {{ isCreationVisible ? 'Hide new vault form' : 'Create another vault' }}
          </Button>
        </div>
      </div>
    </PageContentRail>
  </div>
  <TerminalConfirmation
    :open="showDeleteConfirmation"
    title="Delete vault?"
    message="Delete this vault and its contents?"
    confirm-label="Delete vault"
    @confirm="confirmDelete()"
    @cancel="cancelDeletion()"
  />
  <FirstRunSetupModal v-if="showFirstRunSetup" />
</template>

<style scoped>
/* Short landscape keeps only the metric values; the four columns are too narrow
   for the labels, and the icons already carry their identity. */
@media (min-width: 768px) and (max-height: 620px) {
  .vault-metrics :deep(.terminal-metric p:first-child) {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border-width: 0;
  }

  .vault-resources {
    gap: 0.375rem;
  }

  .vault-resource span,
  .vault-resource strong {
    font-size: 0.75rem;
  }

  .vault-resource span :deep(svg) {
    width: 0.9rem;
    height: 0.9rem;
  }
}
</style>
