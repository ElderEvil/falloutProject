<script setup lang="ts">
import { bugReportOpen } from '@/core/utils/bugDiagnostics'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import TerminalEmptyState from './TerminalEmptyState.vue'

const emit = defineEmits<{ retry: [] }>()

const reload = () => window.location.reload()
</script>

<template>
  <div role="alert" class="p-4 lg:p-8">
    <TerminalEmptyState
      icon="mdi:alert-circle"
      title="This screen stopped working"
      description="Your vault is safe. Try again, or reload the page if it keeps happening."
    >
      <template #actions>
        <div class="flex flex-wrap gap-3">
          <Button variant="outline" @click="emit('retry')">
            <Icon icon="mdi:refresh" class="mr-2" />
            Try again
          </Button>
          <Button variant="ghost" @click="reload">Reload</Button>
          <Button variant="ghost" @click="bugReportOpen = true">Report a bug</Button>
        </div>
      </template>
    </TerminalEmptyState>
  </div>
</template>
