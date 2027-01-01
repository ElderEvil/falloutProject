<script setup lang="ts">
import { computed } from 'vue'
import type { QuestDialogueConversation } from '../models/questDialogues'

const props = defineProps<{ conversation: QuestDialogueConversation | null }>()

const reply = computed(() => props.conversation?.replies[0] ?? null)
</script>

<template>
  <div
    v-if="conversation"
    class="quest-dialogue max-h-24 space-y-1 overflow-y-auto rounded border border-theme-primary/25 bg-theme-primary/5 p-2 text-sm"
  >
    <p v-for="(line, index) in conversation.npc_start" :key="`npc-${index}`" class="flex gap-2">
      <span class="shrink-0 font-bold uppercase text-theme-primary/70">Contact</span>
      <span>{{ line }}</span>
    </p>
    <template v-if="reply">
      <p v-if="reply.party" class="flex gap-2">
        <span class="shrink-0 font-bold uppercase text-theme-primary/70">Party</span>
        <span>{{ reply.party }}</span>
      </p>
      <p v-if="reply.npc" class="flex gap-2">
        <span class="shrink-0 font-bold uppercase text-theme-primary/70">Contact</span>
        <span>{{ reply.npc }}</span>
      </p>
    </template>
  </div>
</template>
