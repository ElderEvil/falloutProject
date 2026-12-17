<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { DEV_GROUPS } from '@/router/devRoutes'
import { useDevPages } from './dev/useDevPages'

const pages = useDevPages()
const groups = computed(() =>
  DEV_GROUPS.map((group) => ({
    group,
    pages: pages.value.filter((page) => page.group === group),
  })).filter((section) => section.pages.length > 0)
)
</script>

<template>
  <div class="space-y-8">
    <header class="space-y-2">
      <h1 class="text-3xl font-bold terminal-glow">Development tools</h1>
      <p class="text-sm text-theme-primary/60">
        Visual previews and test menus, in development builds only. Each preview's state lives in
        its URL, so a link opens the same scenario.
      </p>
    </header>
    <section
      v-for="section in groups"
      :key="section.group"
      :aria-label="section.group"
      class="space-y-3"
    >
      <h2 class="text-xs font-bold tracking-widest text-theme-primary/70 uppercase">
        {{ section.group }}
      </h2>
      <nav :aria-label="`${section.group} pages`" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <RouterLink
          v-for="page in section.pages"
          :key="page.path"
          :to="page.path"
          class="group rounded-lg border border-theme-glow bg-surface p-5 transition-colors hover:border-theme-primary focus-visible:outline-2 focus-visible:outline-theme-primary"
        >
          <h3 class="text-lg font-semibold">{{ page.title }}</h3>
          <p class="mt-2 text-sm leading-relaxed text-theme-primary/60">{{ page.description }}</p>
          <span class="mt-4 block text-xs text-theme-primary/70">{{ page.path }} →</span>
        </RouterLink>
      </nav>
    </section>
  </div>
</template>
