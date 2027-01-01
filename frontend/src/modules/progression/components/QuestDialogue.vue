<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Button } from '@/core/components/ui/button'
import { useSound } from '@/core/composables/useSound'
import type { QuestDialogueConversation, QuestDialogueReply } from '../models/questDialogues'

const props = defineProps<{ conversation: QuestDialogueConversation }>()
const { playSound, stopSound } = useSound()
const asked = ref<QuestDialogueReply[]>([])
const questions = computed(() =>
  props.conversation.replies.filter((reply) => !asked.value.includes(reply))
)

function ask(reply: QuestDialogueReply) {
  asked.value = [...asked.value, reply]
  stopSound('questDialogue')
  playSound('questDialogueChoice', 'ui')
}

onMounted(() => playSound('questDialogue', 'ui'))
onBeforeUnmount(() => stopSound('questDialogue'))
</script>

<template>
  <div
    class="quest-dialogue space-y-3 rounded border border-theme-primary/25 bg-theme-primary/5 p-4 text-base leading-6"
  >
    <div class="space-y-1 border-l-2 border-theme-primary pl-3">
      <p class="text-sm font-bold uppercase text-theme-accent">Contact</p>
      <p v-for="(line, index) in conversation.npc_start" :key="index">{{ line }}</p>
    </div>
    <div v-show="asked.length" aria-live="polite" class="space-y-3">
      <template v-for="reply in asked" :key="reply.party">
        <div class="border-l-2 border-theme-accent/50 pl-3">
          <p class="text-sm font-bold uppercase text-theme-accent">Party</p>
          <p>{{ reply.party }}</p>
        </div>
        <div class="border-l-2 border-theme-primary pl-3">
          <p class="text-sm font-bold uppercase text-theme-accent">Contact</p>
          <p>{{ reply.npc }}</p>
        </div>
      </template>
    </div>
    <div v-if="questions.length" class="flex flex-col items-start gap-2">
      <Button
        v-for="reply in questions"
        :key="reply.party"
        variant="outline"
        class="h-auto min-h-10 max-w-full justify-start py-2 text-left text-base whitespace-normal"
        @click="ask(reply)"
      >
        {{ reply.party }}
      </Button>
    </div>
  </div>
</template>
