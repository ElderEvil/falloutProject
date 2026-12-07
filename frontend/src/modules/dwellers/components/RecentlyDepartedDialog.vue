<script setup lang="ts">
import { ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'
import { Button } from '@/core/components/ui/button'
import { getDeletedDwellers } from '../api/management'
import { useDwellerStore } from '../stores/dweller'
import { getDwellerDisplayName, type DwellerShort } from '../models/dweller'
import DwellerPortrait from './DwellerPortrait.vue'

interface Props {
  open: boolean
  vaultId: string
}

const props = defineProps<Props>()
const emit = defineEmits<{ 'update:open': [open: boolean] }>()

const { management } = useDwellerStore()

const departed = ref<DwellerShort[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const restoringId = ref<string | null>(null)
// Only the latest load may write state: a superseded response must not replace a newer list.
let loadSeq = 0

/** Drop the current rows and invalidate any in-flight load for the previous vault. */
function resetList(): void {
  loadSeq += 1
  departed.value = []
  loading.value = false
  error.value = null
}

async function loadDeparted(): Promise<void> {
  const vaultId = props.vaultId
  if (!vaultId) return
  const seq = ++loadSeq
  loading.value = true
  error.value = null
  try {
    const rows = await getDeletedDwellers(vaultId)
    if (seq !== loadSeq) return
    departed.value = rows
  } catch {
    if (seq !== loadSeq) return
    departed.value = []
    error.value =
      'Recently departed dwellers could not be loaded. Check your connection and try again.'
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function restore(dwellerId: string): Promise<void> {
  if (restoringId.value) return
  restoringId.value = dwellerId
  try {
    const restored = await management.restoreDeletedDweller(dwellerId, props.vaultId)
    if (!restored) return
    // Drop the row in place: the restore already refreshed the roster behind us.
    departed.value = departed.value.filter((entry) => entry.id !== dwellerId)
  } finally {
    restoringId.value = null
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) void loadDeparted()
  },
  { immediate: true }
)

// A vault switch can happen while the dialog stays mounted; never keep the previous vault's
// rows (their ids would be sent to the new vault) — clear, then reload only while open.
watch(
  () => props.vaultId,
  () => {
    resetList()
    if (props.open) void loadDeparted()
  }
)
</script>

<template>
  <TerminalModal
    :open="open"
    title="Recently departed"
    icon="mdi:door-open"
    size="md"
    @update:open="emit('update:open', $event)"
  >
    <div class="flex-1 overflow-y-auto px-5 pt-5 pb-5">
      <p class="text-sm text-theme-primary/70">
        Dwellers who left for the Trading Post pool. Restoring one returns them to the vault at
        their previous level.
      </p>

      <p v-if="loading" class="mt-4 text-sm text-theme-primary/70" role="status">
        Loading departed dwellers…
      </p>

      <div
        v-else-if="error"
        class="mt-4 flex flex-wrap items-center gap-3 rounded border-2 border-danger/60 bg-danger/10 px-3 py-2"
        role="alert"
      >
        <Icon icon="mdi:alert-octagon" class="h-5 w-5 shrink-0 text-danger" :ariaHidden="true" />
        <p class="min-w-0 flex-1 text-sm text-danger/90">{{ error }}</p>
        <Button
          variant="outline"
          size="sm"
          aria-label="Retry loading departed dwellers"
          @click="loadDeparted"
        >
          Retry
        </Button>
      </div>

      <TerminalEmptyState
        v-else-if="!departed.length"
        class="mt-4"
        compact
        icon="mdi:door-open"
        title="No recently departed"
        description="Nobody has left for the Trading Post pool yet."
      />

      <ul v-else class="mt-4 flex flex-col gap-2">
        <li
          v-for="dweller in departed"
          :key="dweller.id"
          class="flex items-center gap-3 rounded border border-theme-primary/20 px-3 py-2"
        >
          <div class="size-12 shrink-0 overflow-hidden rounded-full border border-theme-primary/30">
            <DwellerPortrait
              :thumbnail-url="dweller.thumbnail_url"
              :alt="getDwellerDisplayName(dweller)"
              image-class="h-full w-full object-cover"
              fallback-icon="mdi:account"
            />
          </div>
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-bold text-theme-primary">
              {{ getDwellerDisplayName(dweller) || 'Unnamed dweller' }}
            </p>
            <p class="text-xs text-theme-primary/60">Level {{ dweller.level }}</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            :disabled="restoringId !== null"
            :aria-label="`Restore ${getDwellerDisplayName(dweller) || 'dweller'}`"
            @click="restore(dweller.id)"
          >
            {{ restoringId === dweller.id ? 'Restoring…' : 'Restore' }}
          </Button>
        </li>
      </ul>
    </div>
  </TerminalModal>
</template>
