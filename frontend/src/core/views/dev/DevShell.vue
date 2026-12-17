<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import { apiGet } from '@/core/utils/api'
import { useLocalStorage } from '@vueuse/core'
import { useDevPages } from './useDevPages'

const route = useRoute()
const pages = useDevPages()
// Core cannot reach the auth module; the stored token is the same signal the asset gallery reads.
const token = useLocalStorage<string | null>('token', null)
const current = computed(() =>
  typeof route.meta.devTitle === 'string'
    ? { title: route.meta.devTitle, description: String(route.meta.devDescription) }
    : null
)

// Some previews read live catalogs: say up front whether the backend and a session are there.
const backend = ref<'checking' | 'up' | 'down'>('checking')
onMounted(() => {
  apiGet('/healthcheck', { skipErrorNotification: true }).then(
    () => (backend.value = 'up'),
    () => (backend.value = 'down')
  )
})
</script>

<template>
  <div class="mx-auto max-w-7xl space-y-6 px-4 py-6 font-mono text-theme-primary sm:px-6">
    <header class="space-y-4 border-b border-theme-primary/30 pb-4">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <RouterLink
          to="/dev"
          class="flex items-center gap-1 text-sm font-bold tracking-widest uppercase"
        >
          <Icon icon="mdi:wrench" aria-hidden="true" />
          Dev tools
        </RouterLink>
        <nav aria-label="Development pages" class="flex flex-wrap gap-1">
          <RouterLink
            v-for="page in pages"
            :key="page.path"
            :to="page.path"
            class="rounded border border-transparent px-2 py-1 text-xs text-theme-primary/70 hover:border-theme-primary/40 hover:text-theme-primary aria-[current=page]:border-theme-primary aria-[current=page]:text-theme-primary"
          >
            {{ page.title }}
          </RouterLink>
        </nav>
        <p class="ml-auto flex gap-3 text-xs text-theme-primary/70" role="status">
          <span :class="{ 'text-danger': backend === 'down' }">Backend: {{ backend }}</span>
          <span>{{ token ? 'Signed in' : 'Signed out' }}</span>
        </p>
      </div>
      <div v-if="current" class="space-y-1">
        <h1 class="text-2xl font-bold terminal-glow">{{ current.title }}</h1>
        <p class="text-sm text-theme-primary/60">{{ current.description }}</p>
      </div>
    </header>
    <RouterView />
  </div>
</template>
