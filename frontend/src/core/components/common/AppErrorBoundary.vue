<script setup lang="ts">
import { defineAsyncComponent, getCurrentInstance, h, onErrorCaptured, ref, watch } from 'vue'

// Off the startup path: almost no visit ever needs it.
const AppErrorScreen = defineAsyncComponent({
  loader: () => import('./AppErrorScreen.vue'),
  // If even that chunk is unreachable, a reload is the only thing left to offer.
  errorComponent: () =>
    h('div', { role: 'alert', class: 'p-4' }, [
      h('p', 'This screen stopped working.'),
      h('button', { class: 'underline', onClick: () => window.location.reload() }, 'Reload'),
    ]),
})

const props = defineProps<{
  /** Changing it (e.g. on navigation) gives the content a fresh start. */
  resetKey: string
}>()

// Only these leave a blank screen; a failed update keeps the previous one on display.
// Production builds replace the name with a numbered link.
const BLANK_SCREEN = /^(setup|render) function$|#runtime-[01]$/

const boundary = getCurrentInstance()
const failed = ref(false)

onErrorCaptured((error, source, info) => {
  // A broken widget deeper down only loses itself; the rest of its screen stays usable.
  if (source?.$.parent !== boundary || !BLANK_SCREEN.test(info)) return
  failed.value = true
  // Handled here: letting it through makes a dev build throw mid-update and leave the page blank.
  console.error(error)
  return false
})

watch(
  () => props.resetKey,
  () => {
    failed.value = false
  }
)
</script>

<template>
  <AppErrorScreen v-if="failed" @retry="failed = false" />
  <slot v-else />
</template>
