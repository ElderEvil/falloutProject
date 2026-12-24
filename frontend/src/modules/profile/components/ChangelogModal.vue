<script setup lang="ts">
import { notifyErrorOnce } from '@/core/utils/errorHandler'
import { openExternalUrl } from '@/core/utils/desktop'

/**
 * ChangelogModal - Displays version updates and changelog information
 */
import { ref, computed, watch } from 'vue'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import { Icon } from '@iconify/vue/offline'
import { changelogService, type ChangelogEntry } from '@/modules/profile/services/changelogService'
import { groupChangesByCategory } from '@/modules/profile/models/changelog'
import FormattedChangeDescription from '@/core/components/common/FormattedChangeDescription.vue'
import { getChangelogCategoryIcon } from '@/modules/profile/components/changelogCategoryIcons'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import { compareSemver } from '@/core/utils/semver'

interface Props {
  show: boolean
  currentVersion?: string
  lastSeenVersion?: string
}

interface Emits {
  close: []
  markAsSeen: [version: string]
}

const { currentVersion = '2.7.5', lastSeenVersion = undefined, show } = defineProps<Props>()

const emit = defineEmits<Emits>()

const changelog = ref<ChangelogEntry[]>([])
const loading = ref(false)
const error = ref('')

// Compute entries to show (either all or just new versions)
const entriesToShow = computed(() => {
  if (!lastSeenVersion) {
    return changelog.value.slice(0, 1)
  }

  return changelog.value.filter((entry) => compareSemver(entry.version, lastSeenVersion) > 0)
})

const hasNewVersions = computed(() => entriesToShow.value.length > 0)

const handleMarkAsSeen = () => {
  if (currentVersion) {
    emit('markAsSeen', currentVersion)
  }
  emit('close')
}

const fetchChangelog = async () => {
  loading.value = true
  error.value = ''

  try {
    changelog.value = await changelogService.getChangelog({ limit: 10 })
  } catch (err) {
    error.value = 'Failed to load changelog'
    notifyErrorOnce(err, 'Failed to load changelog')
  } finally {
    loading.value = false
  }
}

const handleViewAllChangelog = () => {
  void openExternalUrl('https://github.com/ElderEvil/falloutProject/blob/master/CHANGELOG.md')
}

// Fetch changelog when modal opens (with immediate:true for initial show=true)
watch(
  () => show,
  (visible) => {
    if (visible) void fetchChangelog()
  },
  { immediate: true }
)
</script>

<template>
  <TerminalModal
    :open="show"
    title="What's new"
    icon="mdi:history"
    size="3xl"
    max-height="80"
    footer-class="flex-shrink-0 border-t border-theme-primary/25 bg-surface-sunken/40 px-5 pt-3 pb-5 sm:justify-between"
    @close="emit('close')"
  >
    <div class="min-h-0 flex-1 overflow-y-auto p-6">
      <!-- Loading state -->
      <div v-if="loading" class="flex items-center justify-center py-12">
        <div class="text-theme-primary">Loading changelog...</div>
      </div>

      <!-- Error state -->
      <div v-else-if="error" class="flex flex-col items-center justify-center py-12">
        <div class="text-danger mb-4">{{ error }}</div>
        <Button variant="default" @click="fetchChangelog">Retry</Button>
      </div>

      <!-- No new versions -->
      <div v-else-if="!hasNewVersions" class="flex flex-col items-center justify-center py-12">
        <Icon icon="mdi:check-circle" class="h-16 w-16 text-theme-primary mb-4" />
        <div class="text-theme-primary text-xl mb-2">All caught up!</div>
        <div class="text-theme-primary/60">You're running the latest version</div>
      </div>

      <!-- Changelog content -->
      <div v-if="!loading && !error && changelog.length > 0" class="space-y-6">
        <div v-for="entry in entriesToShow" :key="entry.version" class="mb-8 last:mb-0">
          <!-- Version header -->
          <div class="flex items-center justify-between mb-4 pb-2 border-b border-theme-primary/20">
            <div class="flex items-center gap-3">
              <Badge variant="default" class="text-lg"> v{{ entry.version }} </Badge>
              <span class="text-theme-primary/60 text-sm font-mono">{{ entry.date_display }}</span>
            </div>
          </div>

          <!-- Changes grouped by category -->
          <div class="space-y-4">
            <div
              v-for="[category, changes] in groupChangesByCategory(entry.changes)"
              :key="`${entry.version}-${category}`"
              class="mb-4"
            >
              <!-- Category header -->
              <div class="flex items-center gap-2 mb-3">
                <Icon
                  :icon="getChangelogCategoryIcon(category)"
                  class="h-5 w-5 text-theme-primary/70"
                />
                <h3 class="font-semibold font-mono text-theme-primary">
                  {{ category }}
                </h3>
              </div>

              <!-- Change items -->
              <ul class="space-y-2 ml-6">
                <li
                  v-for="(change, idx) in changes"
                  :key="`${entry.version}-${idx}`"
                  class="text-theme-primary/75 text-sm leading-relaxed font-mono before:mr-2 before:font-bold before:text-theme-primary before:content-['▸']"
                >
                  <FormattedChangeDescription :description="change.description" />
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <Button variant="outline" @click="handleViewAllChangelog">View Full Changelog</Button>
      <Button v-if="hasNewVersions" variant="default" @click="handleMarkAsSeen">Got it!</Button>
    </template>
  </TerminalModal>
</template>
