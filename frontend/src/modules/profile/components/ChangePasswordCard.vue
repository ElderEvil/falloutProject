<script setup lang="ts">
import { computed, ref } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Alert, AlertDescription } from '@/core/components/ui/alert'
import { Button } from '@/core/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/core/components/ui/card'
import { Input } from '@/core/components/ui/input'
import { Label } from '@/core/components/ui/label'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { changePassword } from '../services/accountService'

/** Mirrors the backend `new_password: Body(min_length=8)` rule. */
const MIN_PASSWORD_LENGTH = 8

const authStore = useAuthStore()
const hasPassword = computed(() => authStore.user?.has_password !== false)

const currentPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const submitting = ref(false)
const error = ref<string | null>(null)
const success = ref<string | null>(null)

const mismatch = computed(
  () => confirmPassword.value.length > 0 && confirmPassword.value !== newPassword.value
)
const canSubmit = computed(
  () =>
    hasPassword.value &&
    !submitting.value &&
    currentPassword.value.length > 0 &&
    newPassword.value.length >= MIN_PASSWORD_LENGTH &&
    confirmPassword.value === newPassword.value
)

function reset(): void {
  currentPassword.value = ''
  newPassword.value = ''
  confirmPassword.value = ''
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  submitting.value = true
  error.value = null
  success.value = null
  try {
    const result = await changePassword({
      current_password: currentPassword.value,
      new_password: newPassword.value,
    })
    reset()
    success.value = `${result.msg}. Every device, this one included, signs out when its session next refreshes.`
  } catch (submitError) {
    error.value = getErrorMessage(submitError, 'Password change failed.')
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <Card class="gap-0 border-theme-primary/20 bg-surface">
    <CardHeader class="pb-4">
      <CardTitle class="text-xl font-bold text-theme-primary">Password</CardTitle>
      <CardDescription>
        Change the password for this account. Other devices will need to sign in again.
      </CardDescription>
    </CardHeader>
    <CardContent class="pt-0">
      <p v-if="!hasPassword" class="text-sm text-theme-primary/70">
        This account signs in with a linked provider and has no password. Use the password reset
        flow to add one.
      </p>

      <form v-else class="flex max-w-md flex-col gap-4" @submit.prevent="submit">
        <div>
          <Label
            for="current-password"
            class="mb-1 block text-sm font-medium text-theme-primary/70"
          >
            Current password
          </Label>
          <Input
            id="current-password"
            v-model="currentPassword"
            type="password"
            autocomplete="current-password"
          />
        </div>
        <div>
          <Label for="new-password" class="mb-1 block text-sm font-medium text-theme-primary/70">
            New password
          </Label>
          <Input
            id="new-password"
            v-model="newPassword"
            type="password"
            autocomplete="new-password"
          />
          <p class="mt-1 text-xs text-theme-primary/60">
            At least {{ MIN_PASSWORD_LENGTH }} characters.
          </p>
        </div>
        <div>
          <Label
            for="confirm-password"
            class="mb-1 block text-sm font-medium text-theme-primary/70"
          >
            Confirm new password
          </Label>
          <Input
            id="confirm-password"
            v-model="confirmPassword"
            type="password"
            autocomplete="new-password"
          />
          <p v-if="mismatch" class="mt-1 text-xs text-danger">Passwords do not match.</p>
        </div>

        <Alert v-if="error" variant="destructive">
          <AlertDescription>{{ error }}</AlertDescription>
        </Alert>
        <p v-if="success" class="flex items-center gap-2 text-sm text-success" role="status">
          <Icon icon="mdi:check-circle" :ariaHidden="true" />
          {{ success }}
        </p>

        <div>
          <Button type="submit" :disabled="!canSubmit">
            {{ submitting ? 'Changing…' : 'Change password' }}
          </Button>
        </div>
      </form>
    </CardContent>
  </Card>
</template>
