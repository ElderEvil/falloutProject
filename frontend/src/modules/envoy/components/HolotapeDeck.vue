<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { Button } from '@/core/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core/components/ui/select'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { formatDateTime } from '@/core/utils/format'
import { useAudioRecorder } from '@/modules/chat/composables/useAudioRecorder'
import { canSendTape, type EnvoySignal, type Holotape } from '../models/envoy'
import { decodeRecording, distort, MAX_SECONDS } from '../models/holotape'
import { envoyService } from '../services/envoyService'
import HolotapePlayer from './HolotapePlayer.vue'

const props = defineProps<{ vaultId: string; signals: EnvoySignal[]; initialTarget: string }>()
defineEmits<{ find: [] }>()
const contacts = computed(() =>
  props.signals.filter((s) => s.vault_id !== props.vaultId && canSendTape(s))
)
const target = ref(props.initialTarget)
const recipient = computed(() => contacts.value.find((s) => s.vault_id === target.value))
const deck = ref<HTMLElement>()
const tapes = ref<Holotape[]>([])
const erasing = ref('')
const busy = ref(false)
const loaded = ref(false)
const error = ref('')
const sent = ref('')
const { startRecording, stopRecording, cancelRecording, recordingDuration, isRecording } =
  useAudioRecorder()
const samples = shallowRef<Float32Array>()
const worn = ref(false)
const pcm = computed(() => (samples.value ? distort(samples.value, worn.value) : ''))
const locked = computed(() => busy.value || isRecording.value || !!samples.value)
const playing = ref('')

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  sent.value = ''
  try {
    await action()
  } catch (e) {
    error.value = getErrorMessage(e, 'Radio relay unavailable. Try again.')
  } finally {
    busy.value = false
  }
}

function refresh() {
  return run(async () => {
    tapes.value = await envoyService.tapes(props.vaultId)
    loaded.value = true
    erasing.value = ''
  })
}
onMounted(refresh)

function erase(id: string) {
  return run(async () => {
    await envoyService.eraseTape(props.vaultId, id)
    tapes.value = tapes.value.filter((t) => t.id !== id)
    erasing.value = ''
  })
}

function record() {
  playing.value = ''
  return run(startRecording)
}

function finish() {
  return run(async () => {
    samples.value = await decodeRecording(await stopRecording())
  })
}
watch(recordingDuration, (seconds) => {
  if (seconds >= MAX_SECONDS && isRecording.value) void finish()
})

function send() {
  const to = recipient.value
  if (!to || !pcm.value) return
  return run(async () => {
    await envoyService.sendTape(props.vaultId, to.vault_id, pcm.value)
    samples.value = undefined
    playing.value = ''
    sent.value = 'Holotape sent to Vault ' + to.number + '.'
  })
}

function reply(id: string) {
  playing.value = ''
  sent.value = ''
  target.value = id
  deck.value?.scrollIntoView({ block: 'start' })
}
</script>

<template>
  <div ref="deck" class="space-y-3">
    <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
    <p v-if="sent" role="status" class="text-theme-primary">{{ sent }}</p>
    <div class="grid items-start gap-4 lg:grid-cols-2">
      <section class="space-y-4 rounded border border-theme-primary/40 bg-surface-sunken p-4">
        <h2 class="font-bold tracking-widest text-theme-primary">TRANSMIT</h2>
        <p v-if="!contacts.length && !locked" class="text-sm">
          Send a hail and wait for the other player to accept.
        </p>
        <Button v-if="!locked" variant="outline" @click="$emit('find')">Find a player</Button>
        <template v-if="contacts.length || locked">
          <Select
            :model-value="target"
            @update:model-value="target = String($event ?? '')"
            :disabled="locked"
          >
            <SelectTrigger aria-label="Recipient" class="w-full"
              ><SelectValue placeholder="Choose a vault"
            /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="s in contacts" :key="s.vault_id" :value="s.vault_id"
                >Vault {{ s.number }} · {{ s.owner_username }}</SelectItem
              >
            </SelectContent>
          </Select>
          <p v-if="target && !recipient" role="alert">Radio line closed.</p>
          <p class="text-sm">
            Record up to {{ MAX_SECONDS }} seconds. Preview the effect before sending. Only the
            processed audio is sent.
          </p>
          <template v-if="samples">
            <div class="flex flex-wrap gap-2">
              <Button
                v-for="(label, index) in ['Radio', 'Damaged tape']"
                :key="label"
                size="sm"
                :variant="worn === !!index ? 'default' : 'outline'"
                :aria-pressed="worn === !!index"
                :disabled="busy"
                @click="worn = !!index"
                >{{ label }}</Button
              >
            </div>
            <HolotapePlayer v-model:playing="playing" id="preview" :pcm="pcm" />
            <Button :disabled="busy || !recipient" @click="send"
              >Send to Vault {{ recipient?.number }}</Button
            >
          </template>
          <Button v-else-if="isRecording" :disabled="busy" @click="finish"
            >Stop recording · {{ recordingDuration }} / {{ MAX_SECONDS }}s</Button
          >
          <Button v-else :disabled="!recipient || busy" @click="record">Record</Button>
          <Button
            v-if="samples || isRecording"
            variant="ghost"
            :disabled="busy"
            @click="
              cancelRecording();
              samples = undefined;
              error = ''
            "
            >Discard</Button
          >
        </template>
      </section>
      <section class="space-y-2 rounded border border-theme-primary/40 p-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-bold tracking-widest text-theme-primary">
            RECEIVED · {{ tapes.length }}/5
          </h2>
          <Button variant="outline" size="sm" :disabled="busy || isRecording" @click="refresh"
            >Refresh</Button
          >
        </div>
        <p class="text-sm">Tapes expire after 24 hours.</p>
        <p v-if="loaded && !tapes.length" class="py-4 text-center text-sm">No holotapes on file.</p>
        <article
          v-for="tape in tapes"
          :key="tape.id"
          class="space-y-3 border-t border-theme-primary/30 py-3"
        >
          <h3 class="break-words font-bold">Vault {{ tape.from_number }} · {{ tape.sender }}</h3>
          <p class="text-xs">{{ formatDateTime(tape.recorded_at) }}</p>
          <HolotapePlayer
            v-model:playing="playing"
            :id="tape.id"
            :pcm="tape.pcm"
            :disabled="busy || isRecording"
          />
          <div class="flex flex-wrap gap-2">
            <template v-if="erasing === tape.id">
              <Button
                size="sm"
                variant="destructive"
                :disabled="busy || isRecording"
                @click="erase(tape.id)"
                >Confirm erase</Button
              >
              <Button size="sm" variant="ghost" @click="erasing = ''">Cancel</Button>
            </template>
            <template v-else>
              <Button
                v-if="contacts.some((s) => s.vault_id === tape.from_vault_id)"
                size="sm"
                variant="outline"
                :disabled="locked"
                @click="reply(tape.from_vault_id)"
                >Reply</Button
              >
              <Button size="sm" variant="ghost" @click="erasing = tape.id">Erase</Button>
            </template>
          </div>
        </article>
      </section>
    </div>
  </div>
</template>
