<script setup lang="ts">
import { computed, defineAsyncComponent, provide, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import BackButton from '@/core/components/common/BackButton.vue'
import TerminalLoadingState from '@/core/components/common/TerminalLoadingState.vue'
import { Button } from '@/core/components/ui/button'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import { Input } from '@/core/components/ui/input'
import { Label } from '@/core/components/ui/label'
import DwellerDetailPane from './DwellerDetailPane.vue'
import ComponentLoader from '@/core/components/common/ComponentLoader.vue'
import { useDwellerDetail } from '../composables/useDwellerDetail'
import { canUseRadaway, getDwellerDisplayName } from '../models/dweller'
import { dwellerDetailKey } from './DwellerDetailContext'
import { formatHeading } from '@/modules/map/utils/bearing'

const TrainingStartModal = defineAsyncComponent({
  loader: () => import('./modals/TrainingStartModal.vue'),
  loadingComponent: ComponentLoader,
  delay: 200,
  timeout: 10000,
})
const ExplorationDurationModal = defineAsyncComponent({
  loader: () => import('@/modules/exploration/components/ExplorationDurationModal.vue'),
  loadingComponent: ComponentLoader,
  delay: 200,
  timeout: 10000,
})

const RoomAssignmentModal = defineAsyncComponent(() => import('./modals/RoomAssignmentModal.vue'))
const props = defineProps<{ dwellerId?: string; vaultId?: string; embedded?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const assignmentOpen = ref(false)
const route = useRoute()
const router = useRouter()

// The full-page detail route carries the dweller id as :dwellerId.
const dwellerId = computed<string>(() => {
  if (props.dwellerId !== undefined) return props.dwellerId
  const fromParam = route.params.dwellerId
  if (typeof fromParam === 'string') return fromParam
  if (Array.isArray(fromParam) && typeof fromParam[0] === 'string') return fromParam[0]
  return ''
})
const vaultId = computed(() => props.vaultId ?? (route.params.id as string))

const ctx = useDwellerDetail(dwellerId, vaultId, {
  onBack: props.embedded ? () => emit('close') : undefined,
  onNavigateToDweller: props.embedded
    ? (id) => {
        void router.replace({ query: { ...route.query, dweller: id } })
      }
    : undefined,
})
provide(dwellerDetailKey, ctx)

const dweller = computed(() => ctx.dweller.value)
const trainingModalOpen = ctx.trainingModalOpen
const renameDialogOpen = ctx.renameDialogOpen
const renameDialogName = ctx.renameDialogName
const renameDialogLastName = ctx.renameDialogLastName
const softDeleteDialogOpen = ctx.softDeleteDialogOpen
const wastelandModalOpen = ctx.wastelandModalOpen
</script>

<template>
  <div>
    <TerminalLoadingState
      v-if="ctx.loading.value"
      full-height
      message="Loading dweller details..."
    />

    <div v-else-if="!dweller" class="error-container">
      <Icon icon="mdi:alert-circle" class="error-icon" />
      <p class="error-text">Dweller not found</p>
      <BackButton :label="embedded ? 'Close' : 'Back to Dwellers'" @click="ctx.actions.onBack()" />
    </div>

    <DwellerDetailPane v-else :embedded="embedded" @choose-room="assignmentOpen = true" />

    <RoomAssignmentModal
      v-if="dweller && assignmentOpen"
      v-model:open="assignmentOpen"
      :dweller="dweller"
      :vault-id="vaultId"
      @assigned="ctx.actions.refresh()"
    />

    <TrainingStartModal
      v-if="dweller"
      v-model="trainingModalOpen"
      :dweller="dweller"
      @started="ctx.actions.onTrainingStarted"
    />
    <ExplorationDurationModal
      v-if="dweller"
      :show="wastelandModalOpen"
      :dweller-name="`${ctx.wastelandPendingDweller.value?.firstName ?? ''} ${ctx.wastelandPendingDweller.value?.lastName ?? ''}`"
      :max-stimpaks="ctx.availableStimpaks.value ?? 0"
      :max-radaways="ctx.availableRadaways.value ?? 0"
      :allow-radaway="canUseRadaway(dweller)"
      :heading="
        ctx.wastelandHeadingDegrees.value !== null
          ? formatHeading(ctx.wastelandHeadingDegrees.value)
          : null
      "
      :heading-degrees="ctx.wastelandHeadingDegrees.value"
      :can-reroll="true"
      :is-suggesting-heading="ctx.wastelandIsSuggestingHeading.value"
      @confirm="ctx.actions.confirmSendToWasteland"
      @cancel="ctx.actions.cancelSendToWasteland"
      @reroll="ctx.actions.rerollWastelandHeading"
      @select-heading="ctx.actions.setWastelandHeading"
    />

    <TerminalModal v-model:open="renameDialogOpen" title="Rename Dweller" size="sm" max-height="60">
      <div class="flex-1 overflow-y-auto px-5 pt-5 pb-5">
        <Label for="rename-dweller" class="mb-1 block text-sm font-medium text-theme-primary/70">
          First name
        </Label>
        <Input
          id="rename-dweller"
          v-model="renameDialogName"
          placeholder="First name"
          :maxlength="32"
        />
        <Label
          for="rename-dweller-last-name"
          class="mb-1 mt-3 block text-sm font-medium text-theme-primary/70"
        >
          Last name (optional)
        </Label>
        <Input
          id="rename-dweller-last-name"
          v-model="renameDialogLastName"
          placeholder="Last name"
          :maxlength="32"
        />
      </div>
      <template #footer>
        <Button variant="secondary" @click="renameDialogOpen = false">Cancel</Button>
        <Button
          variant="default"
          :disabled="!renameDialogName.trim()"
          @click="ctx.actions.confirmRename()"
        >
          Save
        </Button>
      </template>
    </TerminalModal>

    <TerminalModal
      v-model:open="softDeleteDialogOpen"
      title="Soft-delete Dweller"
      size="sm"
      max-height="60"
    >
      <div class="flex-1 overflow-y-auto px-5 pt-5 pb-5">
        <p class="soft-delete-text">
          Soft-delete <strong>{{ getDwellerDisplayName(dweller) }}</strong>? They will leave the
          vault and become tradable at the Trading Post. You can restore them later while they
          remain listed.
        </p>
      </div>
      <template #footer>
        <Button variant="secondary" @click="softDeleteDialogOpen = false">Cancel</Button>
        <Button variant="destructive" @click="ctx.actions.confirmSoftDelete()">Soft-delete</Button>
      </template>
    </TerminalModal>
  </div>
</template>

<style scoped>
.soft-delete-text {
  color: var(--color-theme-primary);
  font-size: 0.875rem;
  line-height: 1.6;
}

.error-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  min-height: 400px;
}

.error-icon {
  width: 4rem;
  height: 4rem;
  color: var(--color-theme-primary);
  filter: drop-shadow(0 0 10px var(--color-theme-glow));
}

.error-text {
  font-size: 1.25rem;
  color: var(--color-theme-primary);
  text-shadow: 0 0 6px var(--color-theme-glow);
}
</style>
