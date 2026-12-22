<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import TerminalModal from './TerminalModal.vue'
import TerminalModalActions from './TerminalModalActions.vue'
import { DialogDescription } from '@/core/components/ui/dialog'

withDefaults(
  defineProps<{
    open: boolean
    title: string
    message: string
    confirmLabel: string
    destructive?: boolean
    /** Failure reason from the owning store; the dialog stays open while it is set. */
    error?: string | null
  }>(),
  { error: null }
)
const emit = defineEmits<{ confirm: []; cancel: [] }>()
</script>

<template>
  <TerminalModal :open="open" :title="title" size="sm" @close="emit('cancel')">
    <div class="min-h-0 overflow-y-auto overscroll-contain p-6 compact-modal:p-4">
      <DialogDescription class="text-base text-theme-primary [overflow-wrap:anywhere]">{{
        message
      }}</DialogDescription>

      <Alert v-if="error" class="mt-4" variant="destructive">
        <Icon icon="mdi:alert-circle-outline" />
        <AlertTitle>CONFIRMATION REFUSED</AlertTitle>
        <AlertDescription>{{ error }}</AlertDescription>
      </Alert>
    </div>
    <template #footer>
      <TerminalModalActions
        cancel-label="Cancel"
        :destructive="destructive"
        :confirm-label="confirmLabel"
        @cancel="emit('cancel')"
        @confirm="emit('confirm')"
      />
    </template>
  </TerminalModal>
</template>
