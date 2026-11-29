import { computed, onScopeDispose, ref } from 'vue'
import { useStorageStore } from '@/modules/storage/stores/storage'
import { defineStore } from 'pinia'
import { useLocalStorage } from '@vueuse/core'
import { getErrorMessage, handleStoreError } from '@/core/utils/errorHandler'
import { useToast } from '@/core/composables/useToast'
import {
  AUTH_TOKENS_REFRESHED_EVENT,
  AUTH_SESSION_EXPIRED_EVENT,
  type RefreshedAuthTokens,
} from '@/core/utils/authSessionEvents'
import { ApiError } from '@/core/utils/api'
import { setAuthTokenProvider } from '@/core/utils/authToken'
import { authService } from '../services/authService'
import type { User } from '../types/user'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useProfileStore } from '@/modules/profile/stores/profile'
import { useEnvoyStore } from '@/modules/envoy/stores/envoy'

export const useAuthStore = defineStore('auth', () => {
  const toast = useToast()

  // State (using VueUse for reactive localStorage)
  const token = useLocalStorage<string | null>('token', null, { flush: 'sync' })
  const refreshToken = useLocalStorage<string | null>('refreshToken', null, { flush: 'sync' })
  const user = useLocalStorage<User | null>('user', null, {
    serializer: {
      read: (v: string) => {
        try {
          return JSON.parse(v)
        } catch {
          return null
        }
      },
      write: (v: User | null) => JSON.stringify(v),
    },
  })

  if (typeof window !== 'undefined') {
    const onExpired = () => {
      clearSession()
      token.value = null
      refreshToken.value = null
      user.value = null
    }
    const onRefreshed = (event: Event) => {
      const { token: refreshedToken, refreshToken: refreshedRefreshToken } = (
        event as CustomEvent<RefreshedAuthTokens>
      ).detail
      token.value = refreshedToken
      if (refreshedRefreshToken) refreshToken.value = refreshedRefreshToken
    }
    window.addEventListener(AUTH_SESSION_EXPIRED_EVENT, onExpired)
    window.addEventListener(AUTH_TOKENS_REFRESHED_EVENT, onRefreshed)
    onScopeDispose(() => {
      window.removeEventListener(AUTH_SESSION_EXPIRED_EVENT, onExpired)
      window.removeEventListener(AUTH_TOKENS_REFRESHED_EVENT, onRefreshed)
    })
  }

  // Human-readable reason from the last failed registration, surfaced inline by
  // the registration form. Cleared at the start of each attempt.
  const registerError = ref('')

  // Session identity changes on login, logout and session expiry. Consumers keep
  // this separate from transport tokens so delayed work can be discarded.
  const sessionGeneration = ref(0)
  setAuthTokenProvider(() => (typeof token.value === 'string' ? token.value : null))

  // Getters
  const isAuthenticated = computed(() => !!token.value)
  const isSuperuser = computed(() => user.value?.is_superuser ?? false)

  // Invalidate account-owned state before replacing credentials or user identity.
  function clearSession(): void {
    sessionGeneration.value++
    useVaultStore().clearSession()
    useStorageStore().reset()
    useProfileStore().clearProfile()
    useEnvoyStore().clearSession()
  }

  // Actions
  async function login(username: string, password: string): Promise<boolean> {
    try {
      const response = await authService.login({ username, password })

      clearSession()
      user.value = null
      token.value = response.data.access_token
      refreshToken.value = response.data.refresh_token

      if (!token.value || !refreshToken.value) {
        return false
      }

      await fetchUser()
      return true
    } catch (error) {
      handleStoreError(error, 'Login failed')
      return false
    }
  }

  async function register(username: string, email: string, password: string): Promise<boolean> {
    registerError.value = ''
    try {
      const response = await authService.register({ username, email, password })

      clearSession()
      user.value = null
      token.value = response.data.access_token
      refreshToken.value = response.data.refresh_token

      if (!token.value || !refreshToken.value) {
        registerError.value = 'Registration failed. Please try again.'
        return false
      }

      // Registration returns user data with tokens, so we can directly set it
      const {
        access_token: _access_token,
        refresh_token: _refresh_token,
        token_type: _token_type,
        ...userData
      } = response.data
      user.value = userData

      return true
    } catch (error) {
      registerError.value = getErrorMessage(error)
      handleStoreError(error, 'Registration failed')
      return false
    }
  }

  async function loginWithTokens(tokens: {
    access_token: string
    refresh_token: string
  }): Promise<boolean> {
    clearSession()
    user.value = null
    token.value = tokens.access_token
    refreshToken.value = tokens.refresh_token

    if (!token.value || !refreshToken.value) return false

    await fetchUser()
    if (!user.value) {
      token.value = null
      refreshToken.value = null
      return false
    }
    return true
  }

  async function fetchUser(): Promise<void> {
    if (!token.value) return
    const generation = sessionGeneration.value

    try {
      const response = await authService.getCurrentUser()
      if (generation !== sessionGeneration.value) return
      if (user.value?.id && user.value.id !== response.data.id) {
        clearSession()
      }
      user.value = response.data
    } catch (error) {
      if (generation !== sessionGeneration.value) return
      handleStoreError(error, 'Failed to fetch user')
      if (error instanceof ApiError && error.status === 401) {
        clearSession()
        token.value = null
        refreshToken.value = null
        user.value = null
      }
    }
  }

  async function refreshAccessToken(): Promise<void> {
    if (!refreshToken.value) return
    await authService.refreshToken()
  }

  async function updateAccount(payload: {
    username?: string | null
    email?: string | null
  }): Promise<boolean> {
    const requestedEmail = payload.email ?? null
    const previousEmail = user.value?.email ?? null
    const emailChanging =
      requestedEmail !== null &&
      requestedEmail.toLowerCase() !== (previousEmail ?? '').toLowerCase()

    const body: { username?: string; email?: string } = {}
    if (payload.username) body.username = payload.username
    if (requestedEmail) body.email = requestedEmail

    try {
      const response = await authService.updateAccount(body)
      user.value = response.data
      if (emailChanging) toast.success(`Verification link sent to ${requestedEmail}`)
      return true
    } catch (error) {
      const status = (error as { status?: number | null }).status
      if (status === 502 && requestedEmail) {
        await fetchUser()
        if (user.value?.email?.toLowerCase() === requestedEmail.toLowerCase()) {
          toast.warning('Email updated; verification email could not be sent.')
          return true
        }
      }
      handleStoreError(error, 'Failed to update account')
      return false
    }
  }

  async function verifyEmail(verificationToken: string): Promise<boolean> {
    try {
      await authService.verifyEmail(verificationToken)
      if (token.value) await fetchUser()
      toast.success('Email verified')
      return true
    } catch (error) {
      handleStoreError(error, 'Email verification failed')
      return false
    }
  }

  async function resendVerificationEmail(): Promise<boolean> {
    try {
      await authService.resendVerificationEmail()
      return true
    } catch (error) {
      handleStoreError(error, 'Failed to resend verification email')
      return false
    }
  }

  async function logout(): Promise<void> {
    const generation = ++sessionGeneration.value
    try {
      if (token.value) {
        await authService.logout()
      }
    } catch (error) {
      handleStoreError(error, 'Logout failed')
    } finally {
      // A newer login owns its credentials even if this logout finishes later.
      if (generation === sessionGeneration.value) {
        clearSession()
        token.value = null
        refreshToken.value = null
        user.value = null
      }
    }
  }

  // Initialize: the server owns the user record (roles, quota, verification),
  // so refresh it on every boot instead of trusting the persisted copy. Without
  // this, a role change only appears after an explicit logout/login.
  if (token.value && !user.value) clearSession()
  const initialization = token.value ? fetchUser() : Promise.resolve()

  return {
    // State
    sessionGeneration,
    registerError,
    token,
    refreshToken,
    user,
    // Getters
    isAuthenticated,
    isSuperuser,
    // Actions
    login,
    register,
    loginWithTokens,
    fetchUser,
    initialization,
    refreshAccessToken,
    updateAccount,
    verifyEmail,
    resendVerificationEmail,
    logout,
  }
})
