<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Icon } from '@iconify/vue'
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
import PetitionPanel from '../components/relationships/PetitionPanel.vue'
import OversightHeader from '../components/relationships/OversightHeader.vue'
import { usePetitionBoardStore } from '../stores/petitionBoard'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/core/components/ui/tabs'

const route = useRoute()
const router = useRouter()
const relationshipStore = useRelationshipStore()
const pregnancyStore = usePregnancyStore()
const { filter: dwellerStore } = useDwellerStore()
const authStore = useAuthStore()
const vaultStore = useVaultStore()

const vaultId = computed(() => route.params.id as string)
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
const pregnanciesCount = computed(() => pregnancyStore.pregnancies.length)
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

/** The board is derived on read; the store owns the fetch so the dweller pane shares it. */
const boardStore = usePetitionBoardStore()
const board = computed(() => boardStore.boardFor(vaultId.value))
const boardCases = computed(() => board.value?.cases ?? [])

const dwellerName = (dwellerId: string): string =>
  dwellerStore.allDwellers.find((entry) => entry.id === dwellerId)?.first_name ?? 'Dweller'

const loadBoard = () => boardStore.fetchBoard(vaultId.value)

/** A ruling changes the pair, so refetch the board and the (possibly new) open case. */
async function refreshAfterRuling() {
  try {
    await Promise.all([
      relationshipStore.fetchVaultRelationships(vaultId.value, { silent: true }),
      boardStore.fetchBoard(vaultId.value),
    ])
  } catch {
    toast.warning('Ruled, but the board did not refresh. Reload to see the new state.')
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
      relationshipStore.fetchVaultRelationships(id),
      pregnancyStore.fetchVaultPregnancies(id),
      dwellerStore.fetchAllDwellers(id),
      loadBoard(),
    ])
  }
})

usePolling(
  () => {
    if (vaultId.value && authStore.token) {
      const id = vaultId.value
      return Promise.all([
        relationshipStore.fetchVaultRelationships(id, { silent: true }),
        boardStore.fetchBoard(id),
      ])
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

/** Clear the chair; the seat store refetches the board so capacity drops back at once. */
const recallOverseer = async () => {
  if (!vaultId.value || boardStore.acting) return
  try {
    await boardStore.recall(vaultId.value)
    toast.success('The chair is vacant. Petitions run at one case until someone is appointed.')
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}
</script>

<template>
  <div class="relative min-h-screen bg-terminal-background font-mono text-terminal-green">
    <!-- Main View -->
    <VaultPageShell>
      <PageContentRail class="flex flex-col gap-6">
        <PageHeader
          title="Relationships &amp; Family"
          icon="mdi:heart-multiple"
          subtitle="Track relationships, pregnancies, and the next generation of your vault."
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
                pair apart. Use Forming and Tensions to inspect each bond and its current progress.
              </p>
            </section>
            <section>
              <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
                <Icon icon="mdi:baby-carriage" class="size-4 shrink-0" />
                Partners and pregnancies
              </h2>
              <p>
                Committed partners sharing Living Quarters may conceive when eligible; conception is
                not guaranteed. Partners and Pregnancies show the current stage. Pair eligibility,
                vault capacity, and active pregnancies affect family planning.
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
              class="total-relationships-count"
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
          <TabsList>
            <TabsTrigger v-for="tab in familyTabs" :key="tab.key" :value="tab.key">
              {{ tab.label }}
            </TabsTrigger>
          </TabsList>
          <!-- Stage 1: All Dwellers / Forming Relationships -->
          <TabsContent
            v-if="activeStage === 'forming'"
            value="forming"
            class="min-w-0 space-y-5 py-2"
          >
            <div>
              <h2 class="flex items-center gap-2 text-lg font-bold text-theme-primary">
                <Icon icon="mdi:account-group" class="h-5 w-5" />
                Forming Relationships
              </h2>
              <p class="mt-1 text-sm leading-6 text-theme-primary/60">
                Dwellers in the same room will gradually change their affinity: same-race and
                high-Charisma pairs grow faster, while incompatible pairs can drift apart. Romance
                can begin at 70+ affinity.
              </p>
            </div>
            <RelationshipList
              v-if="vaultId"
              :vaultId="vaultId"
              stageFilter="forming"
              @select-dweller="navigateToDweller"
              @separate="separateDweller"
            />
          </TabsContent>

          <TabsContent
            v-if="activeStage === 'tensions'"
            value="tensions"
            class="min-w-0 space-y-5 py-2"
          >
            <div>
              <h2 class="flex items-center gap-2 text-lg font-bold text-theme-primary">
                <Icon icon="mdi:sword-cross" class="h-5 w-5" />
                Tensions
              </h2>
              <p class="mt-1 text-sm leading-6 text-theme-primary/60">
                Worst first. Sharing a room costs output and happiness; separating a pair freezes
                the state, and affinity has to climb back over the leave threshold to clear it.
              </p>
            </div>
            <OversightHeader
              v-if="board"
              :board="board"
              :recalling="boardStore.acting"
              @recall="recallOverseer"
            />
            <PetitionPanel
              v-for="openCase in boardCases"
              :key="openCase.relationship_id"
              :vault-id="vaultId"
              :petition-case="openCase"
              :grace-ticks="board?.grace_ticks ?? 0"
              :souring-decays-affinity="board?.souring_decays_affinity ?? false"
              :requester-name="dwellerName(openCase.requester_id)"
              :subject-name="dwellerName(openCase.subject_id)"
              @refresh="refreshAfterRuling"
            />
            <p
              v-if="board && boardCases.length === 0"
              class="petition-empty text-sm leading-6 text-theme-primary/60"
            >
              No cases on the board. A tension pair files a petition here once the pair is eligible
              for a ruling.
            </p>
            <RelationshipList
              v-if="vaultId"
              :vaultId="vaultId"
              stageFilter="tensions"
              @select-dweller="navigateToDweller"
              @separate="separateDweller"
            />
          </TabsContent>

          <!-- Stage 2: Partners -->
          <TabsContent
            v-if="activeStage === 'partners'"
            value="partners"
            class="min-w-0 space-y-5 py-2"
          >
            <div>
              <h2 class="flex items-center gap-2 text-lg font-bold text-theme-primary">
                <Icon icon="mdi:human-male-female" class="h-5 w-5" />
                Partner Couples
              </h2>
              <p class="mt-1 text-sm leading-6 text-theme-primary/60">
                Committed partners in living quarters have a chance to conceive (configurable via
                game settings).
              </p>
            </div>
            <RelationshipList
              v-if="vaultId"
              :vaultId="vaultId"
              stageFilter="partners"
              @select-dweller="navigateToDweller"
              @separate="separateDweller"
            />
          </TabsContent>

          <!-- Stage 3: Pregnancies -->
          <TabsContent
            v-if="activeStage === 'pregnancies'"
            value="pregnancies"
            class="min-w-0 space-y-5 py-2"
          >
            <div>
              <h2 class="flex items-center gap-2 text-lg font-bold text-theme-primary">
                <Icon icon="mdi:baby-carriage" class="h-5 w-5" />
                Active Pregnancies
              </h2>
              <p class="mt-1 text-sm leading-6 text-theme-primary/60">
                Pregnancies last 3 hours. Babies inherit traits from both parents.
              </p>
            </div>
            <PregnancyTracker v-if="vaultId" :vaultId="vaultId" :autoRefresh="true" />
          </TabsContent>

          <!-- Stage 4: Children -->
          <TabsContent
            v-if="activeStage === 'children'"
            value="children"
            class="min-w-0 space-y-5 py-2"
          >
            <div>
              <h2 class="flex items-center gap-2 text-lg font-bold text-theme-primary">
                <Icon icon="mdi:human-child" class="h-5 w-5" />
                Growing Children
              </h2>
              <p class="mt-1 text-sm leading-6 text-theme-primary/60">
                Children grow to adults after 3 hours. They consume resources but cannot work until
                grown.
              </p>
            </div>
            <ChildrenList v-if="vaultId" :vaultId="vaultId" @select="navigateToDweller" />
          </TabsContent>
        </Tabs>
      </PageContentRail>
    </VaultPageShell>
  </div>
</template>
