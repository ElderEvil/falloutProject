<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { useStorageStore } from '../stores/storage'

const props = defineProps<{ vaultId: string }>()
const storage = useStorageStore()
const { gearSuggestions } = storeToRefs(storage)
const listId = useId()

const expanded = ref(false)
const count = computed(() => gearSuggestions.value?.count ?? 0)
const suggestions = computed(() => gearSuggestions.value?.suggestions ?? [])
const summary = computed(
  () => `${count.value} unassigned item${count.value === 1 ? '' : 's'} would improve someone`
)

// Vault-scoped like the maintenance panel: reload when the vault changes.
watch(
  () => props.vaultId,
  (vaultId) => {
    if (vaultId) void storage.loadGearSuggestions(vaultId)
  },
  { immediate: true }
)
</script>

<template>
  <section v-if="count > 0" aria-label="Gear suggestions" class="font-mono text-xs">
    <Button
      variant="ghost"
      size="xs"
      class="h-auto justify-start gap-1 px-0 py-0 font-normal text-theme-accent/70 hover:bg-transparent hover:text-theme-accent"
      :aria-expanded="expanded"
      :aria-controls="expanded ? listId : undefined"
      @click="expanded = !expanded"
    >
      <span>{{ summary }}</span>
      <Icon
        :icon="expanded ? 'mdi:chevron-up' : 'mdi:chevron-down'"
        class="size-4 shrink-0"
        :ariaHidden="true"
      />
    </Button>
    <ul v-if="expanded" :id="listId" class="mt-2 space-y-1">
      <li
        v-for="suggestion in suggestions"
        :key="suggestion.item_id"
        class="flex items-baseline justify-between gap-3"
      >
        <span class="min-w-0 truncate">
          <span class="text-theme-primary">{{ suggestion.item_name }}</span>
          <span class="text-theme-accent/70"> → {{ suggestion.dweller_name }}</span>
        </span>
        <span class="shrink-0 text-theme-accent">{{ suggestion.gain_label }}</span>
      </li>
    </ul>
    <p v-if="expanded && count > suggestions.length" class="mt-1 text-theme-accent/60">
      showing the first {{ suggestions.length }}
    </p>
  </section>
</template>
