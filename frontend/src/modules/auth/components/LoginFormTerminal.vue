<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Button } from '@/core/components/ui/button'
import { useAsyncAction } from '@/core/composables/useAsyncAction'
import { useSound } from '@/core/composables/useSound'
import { useAuthStore } from '../stores/auth'
import { getLastAuthMethod, setLastAuthMethod } from '../utils/lastAuthMethod'
import OAuthProviderButtons from './OAuthProviderButtons.vue'
import AuthTerminalField from './AuthTerminalField.vue'
import AuthTerminalFrame from './AuthTerminalFrame.vue'

const authStore = useAuthStore()
const router = useRouter()
const { playMusic } = useSound()
onMounted(() => playMusic('mainMenu'))
const email = ref('')
const password = ref('')
const error = ref('')
const lastMethod = ref(getLastAuthMethod())

const { run: runLogin, isLoading } = useAsyncAction(
  (currentEmail: string, currentPassword: string) => authStore.login(currentEmail, currentPassword),
  { context: 'Unable to authenticate', showToast: false }
)

const handleSubmit = async () => {
  if (isLoading.value) return
  error.value = ''
  const success = await runLogin(email.value, password.value)
  if (success) {
    setLastAuthMethod('password')
    await router.push('/')
  } else {
    error.value = 'Invalid email or password'
  }
}
</script>

<template>
  <AuthTerminalFrame
    class="[@media(max-height:550px)]:py-2 [@media(max-height:550px)]:[&_[data-slot=card-header]]:py-2 [@media(max-height:550px)]:[&_[data-slot=card-content]]:py-2 [@media(max-height:550px)]:[&_.system-messages]:hidden"
    title="Vault Network Access Terminal"
    :status="isLoading ? 'VERIFYING CREDENTIALS...' : 'AWAITING CREDENTIALS...'"
    :error="error"
    error-detail="ACCESS DENIED - INVALID CREDENTIALS"
  >
    <form
      class="flex flex-col gap-5 [@media(max-height:550px)]:gap-2"
      @submit.prevent="handleSubmit"
    >
      <AuthTerminalField
        id="login-username"
        v-model="email"
        label="EMAIL"
        type="email"
        placeholder="overseer@vault-tec.com"
        autocomplete="email"
        required
      />
      <AuthTerminalField
        id="login-password"
        v-model="password"
        label="PASSWORD"
        type="password"
        placeholder="••••••••"
        autocomplete="current-password"
        required
      />
      <Button type="submit" class="w-full border-theme-primary" :disabled="isLoading">
        <span v-if="!isLoading" aria-hidden="true">►</span>
        {{ isLoading ? 'AUTHENTICATING...' : 'AUTHENTICATE' }}
        <span v-if="!isLoading" aria-hidden="true">◄</span>
      </Button>
      <p
        v-if="lastMethod === 'password'"
        class="text-right font-mono text-[10px] tracking-widest text-theme-primary/60"
      >
        LAST USED
      </p>
    </form>

    <OAuthProviderButtons label="OR AUTHENTICATE WITH" />

    <template #links>
      <p>
        New here?
        <router-link
          to="/register"
          class="font-bold text-theme-primary underline underline-offset-4 hover:text-theme-primary/80"
          >Create an account</router-link
        >
      </p>
      <p>
        Forgot your password?
        <router-link
          to="/forgot-password"
          class="font-bold text-theme-primary underline underline-offset-4 hover:text-theme-primary/80"
          >Reset it</router-link
        >
      </p>
    </template>
  </AuthTerminalFrame>
</template>
