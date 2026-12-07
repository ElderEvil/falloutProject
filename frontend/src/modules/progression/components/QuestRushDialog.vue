<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import type { VaultQuest } from '../models/quest'
import { rushBottlesLabel } from '../models/quest'

interface Props {
  show: boolean
  quest: VaultQuest | null
  /** Bottles in storage; `null` means the count has not loaded yet (not "none"). */
  nukaColaCount?: number | null
  isSubmitting?: boolean
}

const props = withDefaults(defineProps<Props>(), { nukaColaCount: null, isSubmitting: false })

const emit = defineEmits<{ close: []; confirm: [] }>()

/** The server's quote travels on the quest; the dialog never prices a rush itself. */
const price = computed(() => props.quest?.rush_price_bottles ?? null)
const priceLabel = computed(() => (price.value === null ? '' : rushBottlesLabel(price.value)))
const countLabel = computed(() => {
  if (props.nukaColaCount === null) return 'your stored bottles (count still loading)'
  return props.nukaColaCount === 1 ? '1 stored bottle' : `${props.nukaColaCount} stored bottles`
})
const short = computed(
  () => price.value !== null && props.nukaColaCount !== null && props.nukaColaCount < price.value
)
</script>

<template>
  <TerminalModal
    :open="show && !!quest"
    :title="`Rush ${quest?.title ?? 'quest'}?`"
    icon="mdi:bottle-tonic-outline"
    size="md"
    @close="emit('close')"
  >
    <div class="space-y-4 p-6 text-theme-primary">
      <p v-if="price !== null" class="text-sm">
        Finishing the current leg now costs
        <strong class="text-theme-accent">{{ priceLabel }}</strong> out of {{ countLabel }}.
      </p>
      <p v-else class="text-sm text-warning">This quest has no leg left to rush.</p>

      <p class="flex items-start gap-2 text-sm text-warning" role="note">
        <Icon icon="mdi:alert-outline" class="mt-0.5 size-4 shrink-0" ariaHidden="true" />
        <span>
          A repelled party still spends the bottles: the rush buys the encounter's resolution, not a
          win. If the party is repelled you keep no rewards and must retry the quest.
        </span>
      </p>

      <p v-if="short" class="text-sm text-danger" role="alert">
        You do not have enough Nuka-Cola for this rush.
      </p>
      <p class="text-xs text-theme-primary/60">
        The server prices the rush; the result reports exactly what was spent.
      </p>
    </div>

    <template #footer>
      <TerminalModalActions
        cancel-label="Cancel"
        :confirm-label="isSubmitting ? 'Rushing...' : 'Rush Quest'"
        confirm-icon="mdi:bottle-tonic-outline"
        :confirm-disabled="isSubmitting || price === null || short"
        @cancel="emit('close')"
        @confirm="emit('confirm')"
      />
    </template>
  </TerminalModal>
</template>
