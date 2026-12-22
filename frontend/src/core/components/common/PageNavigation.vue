<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import { RouterLink, useRouter } from 'vue-router'
import BackButton from '@/core/components/common/BackButton.vue'
import { useGoBack } from '@/core/composables/useGoBack'

interface BreadcrumbItem {
  label: string
  to?: RouteLocationRaw
}

const props = withDefaults(
  defineProps<{
    breadcrumbs: BreadcrumbItem[]
    backLabel?: string
    backTo?: RouteLocationRaw
    /**
     * Prefer browser history over `backTo` when expanding a modal into a page:
     * Back then returns to the surface that opened the modal instead of a
     * hardcoded detail route. Direct links still fall back to `backTo`.
     */
    historyFirst?: boolean
  }>(),
  { backLabel: 'Back', historyFirst: false }
)

const router = useRouter()
const { goBack } = useGoBack()

function navigateBack(): void {
  if (
    props.historyFirst &&
    window.history.length > 1 &&
    typeof window.history.state?.back === 'string'
  ) {
    router.back()
    return
  }
  if (props.backTo) {
    void router.push(props.backTo)
    return
  }
  goBack()
}
</script>

<template>
  <div class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
    <BackButton :label="backLabel" @click="navigateBack" />

    <nav v-if="breadcrumbs.length" aria-label="Breadcrumb">
      <ol
        class="flex flex-wrap items-center gap-1.5 text-sm font-bold tracking-[0.1em] text-theme-primary/80"
      >
        <li
          v-for="(breadcrumb, index) in breadcrumbs"
          :key="breadcrumb.label"
          class="flex items-center gap-1.5"
        >
          <Icon
            v-if="index > 0"
            icon="mdi:chevron-right"
            class="h-3.5 w-3.5 text-theme-primary/50"
            :ariaHidden="true"
          />
          <RouterLink
            v-if="breadcrumb.to"
            :to="breadcrumb.to"
            class="transition-colors hover:text-theme-primary focus-visible:outline-2 focus-visible:outline-dashed focus-visible:outline-offset-2 focus-visible:outline-theme-primary"
          >
            {{ breadcrumb.label }}
          </RouterLink>
          <span v-else aria-current="page" class="text-theme-primary">{{ breadcrumb.label }}</span>
        </li>
      </ol>
    </nav>

    <div v-if="$slots.actions" class="ml-auto flex items-center gap-2">
      <slot name="actions" />
    </div>
  </div>
</template>
