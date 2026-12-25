<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import { useRelationshipStore } from '../stores/relationship'
import { usePregnancyStore } from '../stores/pregnancy'
import {
  hasTension,
  isRelationshipType,
  PARTNER_LINKED_RELATIONSHIP_TYPES,
} from '../models/relationship'
import { allChildren } from '../models/dwellerFamily'
import { usePolling } from '@/core/composables/usePolling'
import PageHeader from '@/core/components/common/PageHeader.vue'
import PageHeaderMetric from '@/core/components/common/PageHeaderMetric.vue'
import PageContentRail from '@/core/components/common/PageContentRail.vue'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useDwellerManagementStore } from '@/modules/dwellers/stores/dwellerManagement'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useToast } from '@/core/composables/useToast'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { useVaultStore } from '@/modules/vault/stores/vault'
import VaultPageShell from '@/core/components/common/VaultPageShell.vue'
import RelationshipList from '../components/relationships/RelationshipList.vue'
import PregnancyTracker from '../components/pregnancy/PregnancyTracker.vue'
import ChildrenList from '../components/relationships/ChildrenList.vue'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/core/components/ui/tabs'

const route = useRoute()
const router = useRouter()
const relationshipStore = useRelationshipStore()
const pregnancyStore = usePregnancyStore()
const { filter: dwellerStore } = useDwellerStore()
const roomStore = useRoomStore()
const authStore = useAuthStore()
const vaultStore = useVaultStore()

const vaultId = computed(() => route.params.id as string)
const roomNames = computed(
  () =>
    new Map(
      roomStore.roomsLoadedVaultId === vaultId.value
        ? roomStore.rooms.map((room) => [room.id, room.name] as const)
        : []
    )
)
type Stage = 'forming' | 'tensions' | 'partners' | 'pregnancies' | 'children'
const STAGES: readonly Stage[] = ['forming', 'tensions', 'partners', 'pregnancies', 'children']
// A room tile's TENSION chip deep-links straight to the triage board.
const activeStage = ref<Stage>(STAGES.find((stage) => stage === route.query.tab) ?? 'forming')

// Stats
/** Total number of relationships in the vault. */
const totalRelationships = computed(() => relationshipStore.relationships.length)
/** Number of relationships that are committed partner links. */
const partnersCount = computed(
  () =>
    relationshipStore.relationships.filter((r) =>
      isRelationshipType(r.relationship_type, PARTNER_LINKED_RELATIONSHIP_TYPES)
    ).length
)
/** Number of active pregnancies in the vault. */
const pregnanciesCount = computed(() => pregnancyStore.activePregnancies.length)
const housing = computed(() => {
  const vault = vaultStore.activeVault
  if (vault?.id !== vaultId.value || vault.population_max == null) return null
  const residents = vault.dweller_count + (vault.awaiting_revival_count ?? 0)
  const spare = vault.population_max - residents - pregnanciesCount.value
  const slots = Math.abs(spare)
  return {
    short: spare < 0,
    label: `${residents}/${vault.population_max} residents · ${pregnanciesCount.value} expected · ${slots} ${spare < 0 ? 'more ' : ''}slot${slots === 1 ? '' : 's'} ${spare < 0 ? 'needed' : 'unreserved'}`,
  }
})
async function recheckSpace() {
  const id = vaultId.value
  const results = await Promise.allSettled([
    vaultStore.refreshVault(id),
    pregnancyStore.fetchVaultPregnancies(id),
  ])
  if (
    vaultId.value === id &&
    results.every((r) => r.status === 'fulfilled') &&
    housing.value?.short
  )
    toast.warning(housing.value.label)
}
async function refreshFamily() {
  const id = vaultId.value
  await Promise.allSettled([
    vaultStore.refreshVault(id),
    dwellerStore.fetchAllDwellers(id, true, true),
  ])
}
/** Number of children currently in the vault. */
const childrenCount = computed(() => allChildren(dwellerStore.allDwellers).length)

// Stages configuration
/** Stage definitions with per-stage relationship counts. */
const stages = computed(() => [
  {
    id: 'forming',
    label: 'Forming',
    icon: 'mdi:account-group',
    count: relationshipStore.relationships.filter(
      (r) =>
        !isRelationshipType(r.relationship_type, PARTNER_LINKED_RELATIONSHIP_TYPES) &&
        r.relationship_type !== 'rival'
    ).length,
  },
  {
    id: 'tensions',
    label: 'Tensions',
    icon: 'mdi:sword-cross',
    count: relationshipStore.relationships.filter(hasTension).length,
  },
  {
    id: 'partners',
    label: 'Partners',
    icon: 'mdi:human-male-female',
    count: partnersCount.value,
  },
  {
    id: 'pregnancies',
    label: 'Pregnancies',
    icon: 'mdi:baby-carriage',
    count: pregnanciesCount.value,
  },
  {
    id: 'children',
    label: 'Children',
    icon: 'mdi:human-child',
    count: childrenCount.value,
  },
])

/** Tab descriptors for the family stage switcher. */
const familyTabs = computed(() =>
  stages.value.map((stage) => ({ key: stage.id, label: `${stage.label} (${stage.count})` }))
)

/** Switch the active family stage tab. */
function setActiveStage(stage: string) {
  activeStage.value = stage as typeof activeStage.value
}

const loadError = ref('')
async function loadRelationships() {
  loadError.value = ''
  try {
    await relationshipStore.fetchVaultRelationships(vaultId.value)
  } catch (e) {
    loadError.value = getErrorMessage(e, 'Failed to load relationships')
  }
}

onMounted(async () => {
  if (vaultId.value && authStore.token) {
    // The roster read is vault-guarded, so adopt this vault before loading.
    const id = vaultId.value
    const session = authStore.sessionGeneration
    await vaultStore.ensureVaultLoaded(id).catch(() => undefined)
    if (vaultId.value !== id || session !== authStore.sessionGeneration) return
    await Promise.all([
      loadRelationships(),
      pregnancyStore.fetchVaultPregnancies(id),
      roomStore.fetchRooms(id),
      dwellerStore.fetchAllDwellers(id),
    ])
  }
})

usePolling(
  () => {
    if (vaultId.value && authStore.token) {
      const id = vaultId.value
      return relationshipStore.fetchVaultRelationships(id, { silent: true })
    }
  },
  { interval: 30_000, immediate: false }
)

/** Navigate to the dweller detail page for the given dweller. */
const navigateToDweller = (dwellerId: string) => {
  router.push(`/vault/${vaultId.value}/dwellers/${dwellerId}`)
}

const dwellerManagementStore = useDwellerManagementStore()
const toast = useToast()

/**
 * The only verb a tension offers: move one dweller out of the shared room.
 * The penalty stops; the tier stays frozen until they room together again.
 */
const separateDweller = async (dwellerId: string) => {
  if (!authStore.token) return
  const name =
    dwellerStore.allDwellers.find((entry) => entry.id === dwellerId)?.first_name ?? 'Dweller'
  try {
    await dwellerManagementStore.unassignDwellerFromRoom(dwellerId)
  } catch (error) {
    toast.error(getErrorMessage(error))
    return
  }
  toast.success(`${name} left the room. The tension is frozen, not healed.`)
  // The move already landed: a failed refresh must not read as a failed move.
  try {
    await relationshipStore.fetchVaultRelationships(vaultId.value, { silent: true })
  } catch {
    toast.warning('Moved, but the board did not refresh. Reload to see the new state.')
  }
}
</script>

<template>
  <div class="relative min-h-screen bg-terminal-background font-mono text-terminal-green">
    <!-- Main View -->
    <VaultPageShell>
      <PageContentRail class="flex min-w-0 flex-col gap-3 md:py-3! lg:py-5!">
        <PageHeader
          title="Relationships &amp; Family"
          icon="mdi:heart-multiple"
          class="mb-0! max-lg:[&>div]:gap-0 max-lg:[&_h1]:text-xl max-lg:[&>div>div>svg]:size-6 max-md:mb-3!"
        >
          <template #help>
            <section>
              <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
                <Icon icon="mdi:heart-multiple-outline" class="size-4 shrink-0" />
                Build bonds
              </h2>
              <p>
                Dwellers sharing Living Quarters gradually build affinity or drift into rivalry.
                Same-race pairs bond faster, Charisma raises the pace, and poor chemistry or
                uncomfortable coworkers (feral ghouls, super mutants, low-generation synths) push a
                pair apart. Sharing another room holds affinity steady. Most pairs lose affinity
                while apart. Estimates assume the current pace continues. Pair Charisma includes
                bonuses.
              </p>
              <p>
                Choose Move together to review available rooms before reassigning both adults.
                Relationships can progress automatically. You can also initiate romance or confirm a
                partnership at 70 affinity and marry partners at 85. Open Bond details to end a
                relationship and review the affinity loss.
              </p>
            </section>
            <section>
              <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
                <Icon icon="mdi:baby-carriage" class="size-4 shrink-0" />
                Partners and pregnancies
              </h2>
              <p>
                Committed partners sharing Living Quarters may conceive when eligible and conception
                is not guaranteed. Partners and Pregnancies show the current stage. Pair
                eligibility, vault capacity, and active pregnancies affect family planning.
              </p>
            </section>
            <section>
              <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
                <Icon icon="mdi:human-child" class="size-4 shrink-0" />
                Follow the next generation
              </h2>
              <p>
                Children progress through youth stages before adulthood. Use Children to follow
                their growth, and open a dweller to inspect their family and available roles.
                Training also lists active apprenticeships; eligible youth can learn alongside
                adults in production rooms.
              </p>
            </section>
          </template>
          <template #actions>
            <PageHeaderMetric
              class="total-relationships-count max-lg:hidden!"
              icon="mdi:heart-multiple"
              :value="totalRelationships"
              :label="totalRelationships === 1 ? 'relationship' : 'relationships'"
              tooltip="Dweller pairs tracked in this vault"
            />
          </template>
        </PageHeader>

        <Tabs
          :model-value="activeStage"
          @update:model-value="(value) => setActiveStage(String(value))"
        >
          <TabsList class="max-w-full flex-wrap justify-start">
            <TabsTrigger
              class="px-2 py-2 text-xs lg:px-4 lg:text-sm"
              v-for="tab in familyTabs"
              :key="tab.key"
              :value="tab.key"
            >
              {{ tab.label }}
            </TabsTrigger>
          </TabsList>
          <TabsContent
            v-if="
              activeStage === 'forming' || activeStage === 'partners' || activeStage === 'tensions'
            "
            :key="activeStage"
            :value="activeStage"
            class="min-w-0 space-y-2"
          >
            <h2 class="sr-only">
              {{
                activeStage === 'forming'
                  ? 'Forming Relationships'
                  : activeStage === 'partners'
                    ? 'Partners'
                    : 'Tensions'
              }}
            </h2>
            <p
              v-if="activeStage === 'tensions'"
              class="tensions-rulings text-xs text-theme-primary/75"
            >
              Worst first. Sharing a room costs output and happiness for rivals. Rule on petitions
              in the Overseer's Office.
            </p>
            <p v-if="activeStage === 'partners'" class="text-xs text-theme-primary/75">
              Committed partners in living quarters may conceive if eligible and the vault has
              space.
            </p>
            <RelationshipList
              v-if="vaultId"
              :vault-id="vaultId"
              :stage-filter="activeStage"
              :room-names="roomNames"
              :error="loadError"
              @retry="loadRelationships"
              @select-dweller="navigateToDweller"
              @separate="separateDweller"
            />
          </TabsContent>

          <!-- Stage 3: Pregnancies -->
          <TabsContent
            v-if="activeStage === 'pregnancies'"
            value="pregnancies"
            class="min-w-0 space-y-3"
          >
            <div>
              <h2 class="flex items-center gap-2 text-lg font-bold text-theme-primary">
                <Icon icon="mdi:baby-carriage" class="h-5 w-5" />
                Active Pregnancies
              </h2>
              <p
                v-if="housing"
                class="mt-1 text-sm"
                :class="housing.short ? 'text-warning' : 'text-theme-primary/75'"
              >
                {{ housing.label }}<span v-if="housing.short"> · Expand Living Quarters</span>
              </p>
            </div>
            <PregnancyTracker
              v-if="vaultId"
              :vaultId="vaultId"
              :autoRefresh="true"
              :housing-short="housing?.short"
              @recheck="recheckSpace"
              @delivered="refreshFamily"
            />
          </TabsContent>

          <!-- Stage 4: Children -->
          <TabsContent v-if="activeStage === 'children'" value="children" class="min-w-0 space-y-3">
            <div>
              <h2 class="flex items-center gap-2 text-lg font-bold text-theme-primary">
                <Icon icon="mdi:human-child" class="h-5 w-5" />
                Growing Children
              </h2>
              <p class="mt-1 text-sm leading-6 text-theme-primary/60">
                Children and teens can apprentice in production rooms.
              </p>
            </div>
            <ChildrenList v-if="vaultId" :vaultId="vaultId" @select="navigateToDweller" />
          </TabsContent>
        </Tabs>
      </PageContentRail>
    </VaultPageShell>
  </div>
</template>
