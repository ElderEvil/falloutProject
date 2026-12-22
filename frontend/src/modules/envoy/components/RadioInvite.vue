<script setup lang="ts">
import { computed, ref, watch, onScopeDispose } from 'vue'
import { useTimeoutFn } from '@vueuse/core'
import { Button } from '@/core/components/ui/button'
import { Input } from '@/core/components/ui/input'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { envoyService } from '../services/envoyService'
import type { RadioContact, EnvoySignal } from '../models/envoy'

const props = defineProps<{ vaultId: string; signals: EnvoySignal[] }>()
const emit = defineEmits<{
  sharing: []
  hail: [contact: RadioContact & { code: string }]
  select: [number: number]
}>()
const mode = ref<'share' | 'enter' | null>(null)
const mine = ref('')
const entry = ref('')
const code = computed(() => entry.value.replace(/[\s-]/g, '').toUpperCase())
const busy = ref(false)
const error = ref('')
const copied = ref(false)
let disposed = false
onScopeDispose(() => {
  disposed = true
})

watch(
  () => props.signals.filter((s) => s.incoming_hail).length,
  (count, previous) => {
    if (count > previous && mode.value === 'share') mode.value = null
  }
)

const { start: expire } = useTimeoutFn(
  () => {
    mine.value = ''
    if (mode.value === 'share') {
      mode.value = null
      error.value = 'Your code expired. Tap My radio code to get a new one.'
    }
  },
  600000,
  { immediate: false }
)

async function run(action: () => Promise<void>) {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    await action()
  } catch (e) {
    error.value = getErrorMessage(e, 'Radio unavailable. Try again.')
  } finally {
    busy.value = false
  }
}

function generate() {
  return run(async () => {
    copied.value = false
    mine.value = (await envoyService.invite(props.vaultId)).code
    if (!disposed) expire()
  })
}

async function copy() {
  try {
    await navigator.clipboard.writeText(mine.value)
    copied.value = true
  } catch {
    error.value = 'Select the code above to copy it manually.'
  }
}

function find() {
  const token = code.value
  if (!/^[A-F0-9]{12}$/.test(token)) {
    error.value = 'Enter the 12 characters from your friend’s radio code.'
    return
  }
  return run(async () => {
    const contact = await envoyService.find(props.vaultId, token)
    if (disposed) return
    const known = props.signals.find((s) => s.vault_id === contact.vault_id)
    if (known && (known.incoming_hail || known.status !== 'UNMET')) {
      emit('select', known.number)
    } else {
      emit('hail', { ...contact, code: token })
    }
    mode.value = null
    entry.value = ''
  })
}

function show(tab: 'share' | 'enter') {
  mode.value = mode.value === tab ? null : tab
  error.value = ''
  if (mode.value === 'share') {
    emit('sharing')
    if (!mine.value) void generate()
  }
}
</script>

<template>
  <section class="space-y-2">
    <p class="text-sm">Connect with a friend anywhere on the map.</p>
    <div class="grid grid-cols-2 gap-2">
      <Button
        class="min-h-11"
        variant="outline"
        :disabled="busy"
        :aria-expanded="mode === 'share'"
        @click="show('share')"
        >My radio code</Button
      >
      <Button
        class="min-h-11"
        variant="outline"
        :disabled="busy"
        :aria-expanded="mode === 'enter'"
        @click="show('enter')"
        >Enter code</Button
      >
    </div>
    <div
      v-if="mode === 'share' && mine"
      class="space-y-2 rounded border border-theme-primary/30 p-3"
    >
      <p class="text-sm">
        Share privately. Anyone with this code can send a hail for 10 minutes. Accept it under
        Waiting for your answer to open the line.
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <strong class="select-all text-lg tracking-wide">{{
          mine.match(/.{4}/g)?.join(' ')
        }}</strong>
        <Button size="sm" variant="outline" :disabled="busy" @click="copy">{{
          copied ? 'Copied' : 'Copy'
        }}</Button>
        <Button size="sm" variant="ghost" :disabled="busy" @click="generate">Replace code</Button>
      </div>
    </div>
    <form v-if="mode === 'enter'" class="flex items-end gap-2" @submit.prevent="find">
      <label class="min-w-0 flex-1 text-sm"
        >Friend’s radio code
        <Input
          v-model="entry"
          :disabled="busy"
          autocomplete="off"
          placeholder="12 characters"
          class="min-h-11 uppercase"
        />
      </label>
      <Button type="submit" class="min-h-11" :disabled="busy || !entry.trim()">Find player</Button>
    </form>
    <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
  </section>
</template>
