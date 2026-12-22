<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '@/core/components/ui/button'
import { useToast } from '@/core/composables/useToast'
import type { ChatMessageDisplay } from '../models/chat'

const { debug, messageId } = defineProps<{
  debug: NonNullable<ChatMessageDisplay['debug']>
  messageId?: string
}>()

const guardrail = computed(() => {
  const check = debug.guardrail
  if (!check) return 'Unavailable'
  if (!check.ran) return 'Not run'
  return check.blocked ? 'Blocked' : 'Allowed'
})

const toast = useToast()

async function copyDiagnostics() {
  try {
    await navigator.clipboard.writeText(JSON.stringify({ messageId, ...debug }, null, 2))
    toast.success('Reply diagnostics copied')
  } catch {
    toast.error('Could not copy diagnostics. Select the details to copy them manually.')
  }
}

function reveal(event: Event) {
  const panel = event.currentTarget as HTMLDetailsElement
  if (panel.open) panel.scrollIntoView?.({ block: 'nearest' })
}
</script>

<template>
  <details
    class="chat-debug mt-2 border-t border-theme-primary/25 text-xs leading-relaxed sm:text-[13px] [overflow-wrap:anywhere]"
    @toggle="reveal"
  >
    <summary
      class="cursor-pointer pt-2 pb-1 font-bold text-theme-primary/85 hover:text-theme-primary"
    >
      <span v-if="debug.model" class="max-sm:hidden">{{ debug.model }} · </span>
      {{
        debug.total_tokens == null
          ? 'Reply details'
          : debug.total_tokens.toLocaleString() + ' tokens'
      }}
      · {{ debug.elapsedMs.toLocaleString() }} ms
      <span v-if="debug.guardrail?.blocked" class="text-danger"> · Blocked</span>
    </summary>
    <div class="rounded bg-surface-sunken p-2">
      <dl
        class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 select-text [&_dt]:text-theme-primary/70"
      >
        <dt>Model</dt>
        <dd>
          {{ debug.model ?? 'Unavailable'
          }}<span v-if="debug.provider"> · {{ debug.provider }}</span>
        </dd>
        <dt>Tokens</dt>
        <dd>{{ debug.prompt_tokens ?? '—' }} in / {{ debug.completion_tokens ?? '—' }} out</dd>
        <dt>Transport</dt>
        <dd>
          {{ debug.transport
          }}<span v-if="debug.firstTokenMs != null">
            · First token {{ debug.firstTokenMs }} ms</span
          >
        </dd>
        <dt>Guardrail</dt>
        <dd :class="{ 'text-danger': debug.guardrail?.blocked }">
          {{ guardrail }}<span v-if="debug.guardrail?.reason"> · {{ debug.guardrail.reason }}</span>
        </dd>
        <template v-for="(decision, i) in debug.jev_decisions" :key="i">
          <dt class="col-span-2 border-t border-theme-primary/20 pt-1">
            Jev · {{ decision.name }}
          </dt>
          <dd
            v-for="(field, name) in decision.fields"
            :key="name"
            class="col-span-2 flex flex-wrap justify-between gap-x-2"
          >
            <span>{{ name }}</span
            ><span
              >{{ field.answer ? 'Yes' : 'No' }} · {{ Math.round(field.confidence * 100) }}%
              confidence</span
            >
          </dd>
        </template>
        <template v-if="messageId"
          ><dt>Message ID</dt>
          <dd class="select-all">{{ messageId }}</dd></template
        >
      </dl>
      <div class="mt-1 flex justify-end">
        <Button variant="ghost" size="sm" class="h-7 text-xs" @click="copyDiagnostics"
          >Copy diagnostics</Button
        >
      </div>
    </div>
  </details>
</template>
