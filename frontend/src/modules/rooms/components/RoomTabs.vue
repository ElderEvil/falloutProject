<script setup lang="ts">
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/core/components/ui/tabs'

/** The tabs under a room's scene. One tab alone shows no tab bar. */
defineProps<{ tabs: Array<{ value: string; label: string }> }>()
const tab = defineModel<string | number>({ default: 'work' })
</script>

<template>
  <Tabs v-model="tab" class="room-tabs">
    <TabsList v-if="tabs.length > 1" class="w-full shrink-0">
      <TabsTrigger v-for="{ value, label } in tabs" :key="value" :value="value">
        {{ label }}
      </TabsTrigger>
    </TabsList>
    <!-- All stay mounted, so switching keeps a half-made choice. -->
    <TabsContent
      v-for="{ value } in tabs"
      v-show="tab === value"
      :key="value"
      :value="value"
      force-mount
      class="room-tab"
    >
      <slot :name="value" />
    </TabsContent>
  </Tabs>
</template>

<style scoped>
.room-tabs {
  display: flex;
  flex: 1 1 clamp(20rem, 38dvh, 30rem);
  flex-direction: column;
  min-height: 12rem;
  gap: 0.75rem;
}

.room-tab {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.75rem;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* The tab scrolls; its panels keep their own height. */
.room-tab > :deep(*) {
  flex-shrink: 0;
}
</style>
