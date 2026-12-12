<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { createGuestPass, revokeGuestPass } from '../api/vault'

const props = defineProps<{ vaultId: string }>()
const router = useRouter()
const open = ref(false)
const link = ref('')
const busy = ref(false)
const message = ref('')

async function updatePass(create: boolean) {
  if (busy.value) return
  busy.value = true
  message.value = ''
  try {
    if (create) {
      const { token } = await createGuestPass(props.vaultId)
      const route = router.resolve({
        name: 'vaultVisit',
        params: { host: props.vaultId },
        hash: '#' + token,
      })
      link.value = new URL(
        route.href,
        import.meta.env.VITE_WEB_ORIGIN || window.location.origin
      ).href
    } else {
      await revokeGuestPass(props.vaultId)
      link.value = ''
      message.value = 'Guest access closed. The old link no longer opens a visit.'
    }
  } catch (error) {
    message.value = getErrorMessage(error, 'Could not update guest access.')
  } finally {
    busy.value = false
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(link.value)
    message.value = 'Link copied. Send it to your guest.'
  } catch {
    message.value = 'Select the link above and copy it manually.'
  }
}
</script>
<template>
  <div class="mb-3 flex w-full justify-end">
    <Button size="sm" variant="outline" @click="open = true"
      ><Icon icon="mdi:account-plus" />Invite visitor</Button
    >
    <TerminalModal v-model:open="open" title="Vault guest pass" size="md">
      <div class="space-y-4 p-5 text-sm">
        <p>
          Anyone signed in with this link can tour your rooms for one hour. Dwellers, supplies and
          controls stay private.
        </p>
        <p class="text-theme-primary/75">
          Creating a link replaces the previous one. Closing access prevents new visits.
        </p>
        <template v-if="link">
          <code
            class="block select-all break-all rounded border border-theme-primary/30 bg-surface-sunken p-3 text-xs"
            >{{ link }}</code
          >
          <Button :disabled="busy" @click="copy">Copy link</Button>
        </template>
        <div class="flex flex-wrap gap-2">
          <Button
            :disabled="busy"
            :variant="link ? 'outline' : 'default'"
            @click="updatePass(true)"
            >{{ link ? 'Replace link' : 'Create link' }}</Button
          >
          <Button variant="ghost" :disabled="busy" @click="updatePass(false)"
            >Close guest access</Button
          >
        </div>
        <p role="status">{{ message }}</p>
      </div>
    </TerminalModal>
  </div>
</template>
