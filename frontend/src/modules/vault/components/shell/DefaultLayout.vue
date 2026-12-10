<script setup lang="ts">
import { computed, defineAsyncComponent, inject, ref } from 'vue'
import { useRoute } from 'vue-router'
import NavBar from './NavBar.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'

const OnboardingSpotlight = defineAsyncComponent(
  () => import('@/modules/progression/components/OnboardingSpotlight.vue')
)

const ExitRequestModal = defineAsyncComponent(
  () => import('@/modules/dwellers/components/modals/ExitRequestModal.vue')
)

defineProps<{
  isFlickering: boolean
  flickerOpacity?: number
}>()

const authStore = useAuthStore()
const isAuthenticated = computed(() => authStore.isAuthenticated)
const scanlinesEnabled = inject('scanlines', ref(true))
const route = useRoute()
// Auth screens are a focused single-task flow: the card owns the login/register switch
// and the global nav would only duplicate it (and its Vaults link is a dead end before
// sign-in). Keep the chrome for the app, drop it for the handshake.
const isAuthRoute = computed(() => route.meta?.authRoute === true)
</script>

<template>
  <div class="flex min-h-screen flex-col">
    <div v-if="scanlinesEnabled" class="scanlines" aria-hidden="true"></div>
    <NavBar
      v-if="!isAuthRoute"
      :is-flickering="isFlickering"
      :flicker-opacity="flickerOpacity"
      :scanlines-enabled="scanlinesEnabled"
    />
    <main
      id="main-content"
      class="flex-grow"
      :class="[
        isAuthRoute ? '' : 'pt-[var(--chrome-height)]',
        { flicker: isFlickering && flickerOpacity === undefined },
      ]"
      :style="flickerOpacity !== undefined ? { opacity: flickerOpacity } : {}"
      role="main"
    >
      <OnboardingSpotlight v-if="isAuthenticated" />
      <slot></slot>
    </main>
    <ExitRequestModal v-if="isAuthenticated" />
  </div>
</template>

<style scoped>
/* Add styles as needed */
</style>
