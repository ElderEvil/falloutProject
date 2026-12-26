<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import OverflowMenu from '@/core/components/common/OverflowMenu.vue'

const emit = defineEmits<{ rename: []; 'soft-delete': [] }>()
</script>

<template>
  <OverflowMenu label="More dweller actions">
    <Button variant="ghost" size="sm" role="menuitem" @click="emit('rename')">
      <Icon icon="mdi:pencil" class="h-4 w-4" />
      Rename
    </Button>
    <Button
      variant="ghost"
      size="sm"
      role="menuitem"
      class="text-danger"
      @click="emit('soft-delete')"
    >
      <Icon icon="mdi:account-remove" class="h-4 w-4" />
      Soft-delete
    </Button>
  </OverflowMenu>
</template>
