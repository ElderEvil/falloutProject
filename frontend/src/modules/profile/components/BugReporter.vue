<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useObjectUrl, useEventListener } from '@vueuse/core'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/core/components/ui/dialog'
import { useToast } from '@/core/composables/useToast'
import { bugReportOpen, type diagnostics } from '@/core/utils/bugDiagnostics'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { prepareScreenshot, submitBugReport } from '../services/bugReportService'

const props = defineProps<{ snapshot: () => ReturnType<typeof diagnostics> }>()
const auth = useAuthStore()
const toast = useToast()
const context = props.snapshot()
const description = ref('')
const screenshot = ref<Blob>()
const preview = useObjectUrl(screenshot)
const input = ref<HTMLInputElement>()
const preparing = ref(false)
const sending = ref(false)
const error = ref('')
const controller = new AbortController()
const { signal } = controller
onBeforeUnmount(() => controller.abort())

async function attach(file?: File) {
  if (!file || !auth.isAuthenticated || sending.value || preparing.value) return
  error.value = ''
  preparing.value = true
  try {
    const image = await prepareScreenshot(file)
    if (!signal.aborted) screenshot.value = image
  } catch (cause) {
    if (!signal.aborted)
      error.value =
        cause instanceof DOMException
          ? 'Cannot read this image. Try another screenshot.'
          : getErrorMessage(cause)
  } finally {
    if (!signal.aborted) preparing.value = false
  }
}

useEventListener(window, 'paste', (event) => {
  if (!bugReportOpen.value) return
  const file = event.clipboardData?.files[0]
  if (!file || !auth.isAuthenticated) return
  event.preventDefault()
  void attach(file)
})

async function send() {
  const text = description.value.trim()
  if (!text || preparing.value || sending.value) return
  sending.value = true
  error.value = ''
  try {
    await submitBugReport({ description: text, context }, screenshot.value, signal)
    if (signal.aborted) return
    bugReportOpen.value = false
    toast.success('Bug report received. Thank you!')
  } catch (cause) {
    if (!signal.aborted) error.value = 'Could not send report. ' + getErrorMessage(cause)
  } finally {
    if (!signal.aborted) sending.value = false
  }
}
</script>

<template>
  <Dialog
    :open="bugReportOpen"
    @update:open="
      (open) => {
        if (!sending) bugReportOpen = open
      }
    "
  >
    <DialogContent
      :show-close-button="!sending"
      class="max-h-[90dvh] overflow-y-auto gap-4 border border-theme-primary/50 bg-surface-sunken text-theme-primary sm:max-w-lg"
    >
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"
          ><Icon icon="mdi:bug-outline" class="size-6" />Report a bug</DialogTitle
        >
        <DialogDescription
          >Describe what you did and what you expected. Leave out passwords and personal
          information.</DialogDescription
        >
      </DialogHeader>
      <form class="grid min-w-0 gap-4" @submit.prevent="send">
        <div class="grid gap-1">
          <label for="bug-description" class="flex justify-between"
            >What happened?<span class="text-xs opacity-75"
              >{{ description.length }} / 4000</span
            ></label
          >
          <textarea
            id="bug-description"
            v-model="description"
            :disabled="sending"
            required
            maxlength="4000"
            rows="4"
            class="w-full resize-y rounded border border-theme-primary/50 bg-black/50 p-3 focus:outline-theme-primary"
            placeholder="I opened the vault, then…"
          />
        </div>
        <div v-if="auth.isAuthenticated" class="flex flex-wrap items-center gap-2">
          <input
            ref="input"
            type="file"
            hidden
            accept="image/jpeg,image/png,image/webp"
            aria-label="Screenshot"
            @change="
              attach(input?.files?.[0]);
              if (input) input.value = ''
            "
          />
          <template v-if="preview">
            <img
              :src="preview"
              alt="Attached screenshot"
              class="max-h-24 max-w-1/2 object-contain rounded border border-theme-primary/50"
            />
            <Button
              type="button"
              variant="ghost"
              :disabled="sending || preparing"
              @click="screenshot = undefined"
              >Remove screenshot</Button
            >
          </template>
          <template v-else>
            <Button
              type="button"
              variant="outline"
              :disabled="sending || preparing"
              @click="input?.click()"
              ><Icon icon="mdi:image-outline" />{{
                preparing ? 'Preparing…' : 'Attach screenshot'
              }}</Button
            >
            <span class="text-xs opacity-80">or paste an image</span>
          </template>
        </div>
        <p v-else class="text-xs">Sign in to attach a screenshot.</p>
        <details class="text-xs">
          <summary class="cursor-pointer">Included diagnostics</summary>
          <pre class="mt-2 whitespace-pre-wrap break-all">{{
            JSON.stringify(context, null, 2)
          }}</pre>
        </details>
        <p v-if="error" role="alert" class="break-words text-destructive">{{ error }}</p>
        <div class="flex justify-end gap-2">
          <Button type="button" variant="ghost" :disabled="sending" @click="bugReportOpen = false"
            >Cancel</Button
          >
          <Button type="submit" :disabled="!description.trim() || preparing || sending"
            ><Icon icon="mdi:send" />{{ sending ? 'Sending…' : 'Send report' }}</Button
          >
        </div>
      </form>
    </DialogContent>
  </Dialog>
</template>
