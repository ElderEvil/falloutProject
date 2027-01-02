<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import { useSidePanel } from '@/core/composables/useSidePanel'
import { useAwayPause } from '@/core/composables/useAwayPause'
import { useVisualEffects, type EffectIntensity } from '@/core/composables/useVisualEffects'
import { useTheme, type ThemeName } from '@/core/composables/useTheme'
import { useRoomRendering } from '@/core/composables/useRoomRendering'
import { useBadgeStyle } from '@/core/composables/useBadgeStyle'
import { useGroupColors } from '@/core/composables/useGroupColors'
import { useProfileStore } from '../stores/profile'
import ThemePicker from '../components/ThemePicker.vue'
import SoundSettingsPanel from '../components/SoundSettingsPanel.vue'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useBackNavigation } from '@/core/composables/useBackNavigation'
import { handleStoreError } from '@/core/utils/errorHandler'
import { useToast } from '@/core/composables/useToast'
import { useOnboardingState } from '@/core/composables/useOnboardingState'
import PageNavigation from '@/core/components/common/PageNavigation.vue'
import SidePanel from '@/core/components/common/SidePanel.vue'
import PageHeader from '@/core/components/common/PageHeader.vue'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/core/components/ui/card'
import { Button } from '@/core/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/core/components/ui/tabs'
import { Switch } from '@/core/components/ui/switch'
import { Label } from '@/core/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/core/components/ui/toggle-group'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'

const route = useRoute()
const router = useRouter()
const preferenceTabs = ['appearance', 'sound', 'notifications', 'gameplay'] as const
const activeTab = computed(
  () => preferenceTabs.find((tab) => tab === route.query.tab) ?? 'appearance'
)
const selectTab = (value: string | number) => {
  void router.replace({ query: { ...route.query, tab: String(value) } })
}

const { isCollapsed } = useSidePanel()
const backNav = useBackNavigation('Preferences', () => '/profile')
const vaultStore = useVaultStore()
const {
  flickering,
  scanlines,
  glowIntensity,
  glowClass,
  prefersReducedMotion,
  toggleFlickering,
  toggleScanlines,
  livingVault,
  livingVaultPace,
  toggleLivingVault,
  setGlowIntensity,
  enableAllEffects,
  disableAllEffects,
  resetToDefaults,
} = useVisualEffects()
const { pauseWhenAway } = useAwayPause()

const { currentTheme, setTheme } = useTheme()
const { showRoomImages, toggleRoomImages } = useRoomRendering()
const { isMonochrome, toggleBadgeStyle } = useBadgeStyle()
const { groupColors, toggleGroupColors } = useGroupColors()
const profileStore = useProfileStore()
const toast = useToast()
const { resumeGuide, replayOrientation } = useOnboardingState()
const currentVaultId = computed(() => vaultStore.currentVaultId)

const resumeGuideForVault = () => {
  if (!currentVaultId.value) return
  resumeGuide(currentVaultId.value)
  toast.success('Guide resumed for this vault')
}

const replayGuideForVault = () => {
  if (!currentVaultId.value) return
  replayOrientation(currentVaultId.value)
  toast.success('The guide will replay its open steps for this vault')
}

const pauseOnIncident = computed(
  () => profileStore.profile?.preferences?.pause_on_incident === true
)
const savingIncidentPause = ref(false)
async function setPauseOnIncident(enabled: boolean) {
  savingIncidentPause.value = true
  try {
    await profileStore.savePreferences({ pause_on_incident: enabled })
  } catch (error) {
    handleStoreError(error, 'Failed to save incident pause preference')
  } finally {
    savingIncidentPause.value = false
  }
}

const classicLegendaryPortraits = computed(
  () => profileStore.profile?.preferences?.classic_legendary_portraits === true
)
const savingClassicLegendaryPortraits = ref(false)
async function setClassicLegendaryPortraits(enabled: boolean) {
  savingClassicLegendaryPortraits.value = true
  try {
    await profileStore.savePreferences({ classic_legendary_portraits: enabled })
  } catch (error) {
    handleStoreError(error, 'Failed to save classic legendary portraits preference')
  } finally {
    savingClassicLegendaryPortraits.value = false
  }
}

const notificationCategories = [
  {
    key: 'exploration_updates',
    label: 'Exploration Updates',
    description: 'Routine events while a dweller explores',
  },
  {
    key: 'arrivals_and_completions',
    label: 'Arrivals & Completions',
    description: 'Exploration and quest party returns',
  },
  {
    key: 'advancement',
    label: 'Dweller Advancement',
    description: 'Level-ups and training progress',
  },
  {
    key: 'social_activity',
    label: 'Social Activity',
    description: 'Relationships, pregnancies, births, and petitions',
  },
  { key: 'crafting', label: 'Crafting', description: 'Crafting completion updates' },
  {
    key: 'vault_activity',
    label: 'Vault Activity',
    description: 'Radio arrivals and routine radio changes',
  },
] as const

const disabledNotificationCategories = computed(() => {
  const settings = profileStore.profile?.preferences?.notifications
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return []
  const disabled = (settings as Record<string, unknown>).disabled_categories
  return Array.isArray(disabled)
    ? disabled.filter((category): category is string => typeof category === 'string')
    : []
})

// Optimistic selection: each toggle builds on the previous click's payload
// instead of the last confirmed server state, so rapid clicks cannot overwrite
// each other while a save is still in flight.
const pendingDisabledCategories = ref<Set<string> | null>(null)

const effectiveDisabledCategories = computed<string[]>(() =>
  pendingDisabledCategories.value !== null
    ? [...pendingDisabledCategories.value]
    : disabledNotificationCategories.value
)

const notificationCategoryEnabled = (category: string) =>
  !effectiveDisabledCategories.value.includes(category)

const savingCategories = ref(new Set<string>())
const isSavingCategory = (category: string) => savingCategories.value.has(category)

const toggleNotificationCategory = (category: string, next?: boolean) => {
  const disabled = new Set(effectiveDisabledCategories.value)
  const shouldEnable = next ?? disabled.has(category)
  if (shouldEnable) disabled.delete(category)
  else disabled.add(category)
  const payload = [...disabled]
  pendingDisabledCategories.value = disabled
  savingCategories.value.add(category)
  void profileStore
    .savePreferences({ notifications: { version: 1, disabled_categories: payload } })
    .then(() => {
      // Keep later clicks: only drop the pending state if nothing changed since this save.
      const pending = pendingDisabledCategories.value
      if (
        pending !== null &&
        pending.size === payload.length &&
        payload.every((c) => pending.has(c))
      )
        pendingDisabledCategories.value = null
    })
    .catch((error: unknown) => {
      // Revert to the last confirmed server state so the toggle reflects reality.
      pendingDisabledCategories.value = null
      handleStoreError(error, 'Failed to save notification preferences')
    })
    .finally(() => {
      savingCategories.value.delete(category)
    })
}

// Persist theme to the user profile so fetchProfile() does not reset the
// local choice back to the server-side preference on the next profile load.
const handleThemeChange = (themeName: ThemeName) => {
  setTheme(themeName)
  void profileStore.savePreferences({ theme: themeName }).catch((error: unknown) => {
    handleStoreError(error, 'Failed to save theme preference')
  })
}

// Get injected glow class from App.vue (with fallback)
const injectedGlowClass = inject('glowClass', glowClass)

const VAULT_PACES = [
  { value: 0.5, label: 'Slow' },
  { value: 1, label: 'Normal' },
  { value: 1.5, label: 'Fast' },
]

const glowIntensityOptions: { value: EffectIntensity; label: string; description: string }[] = [
  { value: 'off', label: 'Off', description: 'No glow effects' },
  { value: 'subtle', label: 'Subtle', description: 'Minimal glow for readability' },
  { value: 'normal', label: 'Normal', description: 'Standard CRT glow' },
  { value: 'strong', label: 'Strong', description: 'Maximum retro aesthetics' },
]

const handleGlowSelect = (value: unknown) => {
  if (typeof value !== 'string') return
  const match = glowIntensityOptions.find((option) => option.value === value)
  if (match !== undefined) setGlowIntensity(match.value)
}
</script>

<template>
  <div
    class="relative min-h-screen bg-terminal-background font-mono text-theme-primary [text-shadow:none]"
  >
    <div class="vault-layout">
      <SidePanel :vault-id="vaultStore.currentVaultId" />

      <div class="main-content" :class="{ collapsed: isCollapsed }">
        <div class="container mx-auto px-4 py-6 lg:px-8">
          <div class="max-w-4xl mx-auto space-y-4">
            <PageHeader
              title="Preferences"
              icon="mdi:cog"
              subtitle="Customize how your vault looks, sounds, and keeps you informed."
            >
              <template #back>
                <PageNavigation
                  class="max-md:pl-12"
                  :back-label="backNav.backLabel()"
                  :back-to="backNav.backTo()"
                  :breadcrumbs="backNav.breadcrumbs()"
                />
              </template>
            </PageHeader>

            <Tabs :model-value="activeTab" @update:model-value="selectTab">
              <div class="overflow-x-auto">
                <!-- @vue-ignore -->
                <TabsList aria-label="Preference categories" class="min-w-full w-max">
                  <TabsTrigger
                    v-for="tab in preferenceTabs"
                    :key="tab"
                    :value="tab"
                    class="min-h-11 px-2 text-xs sm:px-5 sm:text-sm"
                  >
                    {{ tab.charAt(0).toUpperCase() + tab.slice(1) }}
                  </TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="appearance" class="flex flex-col gap-4">
                <!-- Appearance -->
                <Card>
                  <CardHeader>
                    <CardTitle class="flex items-center gap-2 text-xl font-bold text-theme-primary">
                      <Icon icon="mdi:palette" class="text-xl" />
                      Appearance
                    </CardTitle>
                    <CardDescription>
                      Your theme follows your account. Visual effects and display options are saved
                      on this device.
                    </CardDescription>
                  </CardHeader>
                  <CardContent class="space-y-6">
                    <div>
                      <h3 class="subsection-label">Color Theme</h3>
                      <p class="text-theme-primary/60 mb-3 text-xs">
                        Choose a color palette inspired by different Fallout games.
                      </p>

                      <ThemePicker
                        :model-value="currentTheme.name"
                        @update:model-value="handleThemeChange"
                      />
                    </div>

                    <div>
                      <h3 class="subsection-label">CRT Visual Effects</h3>
                      <p class="text-theme-primary/60 mb-3 text-xs">
                        Configure retro terminal effects. Disable these for better accessibility or
                        performance.
                      </p>

                      <!-- Flickering Toggle -->
                      <Label class="setting-row cursor-pointer">
                        <div class="setting-info">
                          <div class="flex items-center gap-2">
                            <Icon icon="mdi:flash" class="text-xl text-theme-primary" />
                            <h4 class="setting-label">Screen Flickering</h4>
                          </div>
                          <p class="setting-description">
                            Subtle animation that simulates old CRT monitors<span
                              v-if="prefersReducedMotion"
                            >
                              — turned off because your system requests reduced motion</span
                            >
                          </p>
                        </div>
                        <Switch
                          :checked="flickering"
                          :disabled="prefersReducedMotion"
                          :aria-label="
                            prefersReducedMotion
                              ? 'Screen flickering disabled by reduced-motion setting'
                              : flickering
                                ? 'Disable flickering'
                                : 'Enable flickering'
                          "
                          @update:checked="() => toggleFlickering()"
                        />
                      </Label>

                      <!-- Scanlines Toggle -->
                      <Label class="setting-row cursor-pointer">
                        <div class="setting-info">
                          <div class="flex items-center gap-2">
                            <Icon icon="mdi:view-sequential" class="text-xl text-theme-primary" />
                            <h4 class="setting-label">Scanlines</h4>
                          </div>
                          <p class="setting-description">
                            Horizontal line overlay for authentic terminal feel
                          </p>
                        </div>
                        <Switch
                          :checked="scanlines"
                          :aria-label="scanlines ? 'Disable scanlines' : 'Enable scanlines'"
                          @update:checked="() => toggleScanlines()"
                        />
                      </Label>

                      <!-- Living vault -->
                      <Label class="setting-row cursor-pointer">
                        <div class="setting-info">
                          <div class="flex items-center gap-2">
                            <Icon icon="mdi:walk" class="text-xl text-theme-primary" />
                            <h4 class="setting-label">Living vault</h4>
                          </div>
                          <p class="setting-description">
                            Dwellers wander in their rooms and walk to a new one when they move, and
                            room machinery runs
                          </p>
                        </div>
                        <Switch
                          :checked="livingVault"
                          :disabled="prefersReducedMotion"
                          :aria-label="
                            prefersReducedMotion
                              ? 'Living vault disabled by reduced-motion setting'
                              : livingVault
                                ? 'Disable living vault'
                                : 'Enable living vault'
                          "
                          @update:checked="() => toggleLivingVault()"
                        />
                      </Label>

                      <!-- Living vault pace -->
                      <div class="setting-row">
                        <div class="setting-info">
                          <div class="flex items-center gap-2">
                            <Icon icon="mdi:speedometer-slow" class="text-xl text-theme-primary" />
                            <h4 class="setting-label">Vault pace</h4>
                          </div>
                          <p class="setting-description">
                            How fast dwellers walk between rooms and wander inside them
                          </p>
                        </div>
                        <ToggleGroup
                          type="single"
                          :model-value="String(livingVaultPace)"
                          :spacing="8"
                          :disabled="!livingVault"
                          aria-label="Vault pace"
                          @update:model-value="(pace) => pace && (livingVaultPace = Number(pace))"
                        >
                          <ToggleGroupItem
                            v-for="pace in VAULT_PACES"
                            :key="pace.value"
                            :value="String(pace.value)"
                            :aria-label="`Set vault pace to ${pace.label}`"
                            class="glow-option"
                            >{{ pace.label }}</ToggleGroupItem
                          >
                        </ToggleGroup>
                      </div>

                      <!-- Pause when not in use -->
                      <Label class="setting-row cursor-pointer">
                        <div class="setting-info">
                          <div class="flex items-center gap-2">
                            <Icon icon="mdi:pause" class="text-xl text-theme-primary" />
                            <h4 class="setting-label">Pause when not in use</h4>
                          </div>
                          <p class="setting-description">
                            Vault animations rest after 30 seconds away; incidents keep moving
                          </p>
                        </div>
                        <Switch
                          :checked="pauseWhenAway"
                          :disabled="!livingVault"
                          :aria-label="
                            pauseWhenAway
                              ? 'Disable pause when not in use'
                              : 'Enable pause when not in use'
                          "
                          @update:checked="(on) => (pauseWhenAway = on)"
                        />
                      </Label>

                      <!-- Glow Intensity -->
                      <div class="setting-row">
                        <div class="setting-info">
                          <div class="flex items-center gap-2">
                            <Icon icon="mdi:lightbulb-on" class="text-xl text-theme-primary" />
                            <h4 class="setting-label">Text Glow Intensity</h4>
                          </div>
                          <p class="setting-description">
                            Controls the brightness of text glow effects
                          </p>
                          <!-- Live Demo -->
                          <div class="glow-demo mt-3">
                            <span class="demo-label">Preview: </span>
                            <span :class="injectedGlowClass" class="demo-text text-theme-primary">
                              VAULT-TEC TERMINAL
                            </span>
                          </div>
                          <!-- Glow Controls (moved inside setting-info) -->
                          <div class="glow-controls mt-3">
                            <TooltipProvider :delay-duration="200">
                              <ToggleGroup
                                type="single"
                                :model-value="glowIntensity"
                                :spacing="8"
                                class="glow-controls"
                                @update:model-value="handleGlowSelect"
                              >
                                <Tooltip v-for="option in glowIntensityOptions" :key="option.value">
                                  <TooltipTrigger as-child>
                                    <!-- @vue-ignore -->
                                    <ToggleGroupItem
                                      :value="option.value"
                                      :aria-label="`Set glow to ${option.label}`"
                                      class="glow-option"
                                    >
                                      {{ option.label }}
                                    </ToggleGroupItem>
                                  </TooltipTrigger>
                                  <TooltipContent side="top">{{
                                    option.description
                                  }}</TooltipContent>
                                </Tooltip>
                              </ToggleGroup>
                            </TooltipProvider>
                          </div>
                        </div>
                      </div>

                      <div class="flex flex-wrap gap-3 pt-4">
                        <Button variant="outline" size="sm" @click="enableAllEffects">
                          <Icon icon="mdi:eye" class="mr-2" />
                          Enable All Effects
                        </Button>
                        <Button variant="outline" size="sm" @click="disableAllEffects">
                          <Icon icon="mdi:eye-off" class="mr-2" />
                          Disable All Effects
                        </Button>
                        <Button variant="outline" size="sm" @click="resetToDefaults">
                          <Icon icon="mdi:restore" class="mr-2" />
                          Reset Visual Effects
                        </Button>
                      </div>
                    </div>

                    <div>
                      <h3 class="subsection-label">Display</h3>
                      <p class="text-theme-primary/60 mb-3 text-xs">
                        Toggle optional artwork and colour accents.
                      </p>

                      <div class="setting-row">
                        <Label
                          for="room-images"
                          class="setting-info flex-col items-start cursor-pointer"
                        >
                          <span class="setting-label">Room Images</span>
                          <span class="setting-description"
                            >Show detailed vault artwork; turn off on slower devices.</span
                          >
                        </Label>
                        <Switch
                          id="room-images"
                          :checked="showRoomImages"
                          @update:checked="() => toggleRoomImages()"
                        />
                      </div>

                      <div class="setting-row">
                        <Label
                          for="colourful-badges"
                          class="setting-info flex-col items-start cursor-pointer"
                        >
                          <span class="setting-label">Colourful Badges</span>
                          <span class="setting-description"
                            >Use category colours instead of one terminal tone.</span
                          >
                        </Label>
                        <Switch
                          id="colourful-badges"
                          :checked="!isMonochrome"
                          @update:checked="() => toggleBadgeStyle()"
                        />
                      </div>

                      <div class="setting-row">
                        <Label
                          for="map-group-colors"
                          class="setting-info flex-col items-start cursor-pointer"
                        >
                          <span class="setting-label">Colourful Map Markers</span>
                          <span class="setting-description"
                            >Tint place icons by site family: civil, industry, threat, knowledge,
                            spectacle.</span
                          >
                        </Label>
                        <Switch
                          id="map-group-colors"
                          :checked="groupColors"
                          @update:checked="() => toggleGroupColors()"
                        />
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle class="flex items-center gap-2 text-xl font-bold text-theme-primary">
                      <Icon icon="mdi:image-multiple-outline" class="text-xl" />
                      Legendary dweller portraits
                    </CardTitle>
                    <CardDescription>
                      Choose which artwork represents the special dwellers you can recruit.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Label class="setting-row cursor-pointer">
                      <div class="setting-info">
                        <h4 class="setting-label">Use the classic legendary portraits</h4>
                        <p class="setting-description">
                          Off uses the new hand-recreated art (default); on restores the original
                          artwork.
                        </p>
                      </div>
                      <Switch
                        :checked="classicLegendaryPortraits"
                        :disabled="savingClassicLegendaryPortraits || !profileStore.profile"
                        aria-label="Use the classic legendary portraits"
                        @update:checked="setClassicLegendaryPortraits"
                      />
                    </Label>
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="sound" class="flex flex-col gap-4">
                <!-- Sound -->
                <Card>
                  <CardHeader>
                    <CardTitle class="flex items-center gap-2 text-xl font-bold text-theme-primary">
                      <Icon icon="mdi:volume-high" class="text-xl" />
                      Sound
                    </CardTitle>
                    <CardDescription>
                      Sound is off by default. Enable it to add terminal feedback sounds and vault
                      ambience. Sound preferences follow your account.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <SoundSettingsPanel />
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="notifications" class="flex flex-col gap-4">
                <!-- Notifications -->
                <Card>
                  <CardHeader>
                    <CardTitle class="flex items-center gap-2 text-xl font-bold text-theme-primary">
                      <Icon icon="mdi:bell-cog" class="text-xl" />
                      Notification Preferences
                    </CardTitle>
                    <CardDescription>
                      Turn off routine alerts you do not want to receive. Deaths, injuries, critical
                      vault alerts, exit requests, and combat failures always remain enabled.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Label
                      v-for="category in notificationCategories"
                      :key="category.key"
                      class="setting-row cursor-pointer"
                    >
                      <div class="setting-info">
                        <h4 class="setting-label">{{ category.label }}</h4>
                        <p class="setting-description">{{ category.description }}</p>
                      </div>
                      <div class="flex items-center gap-2">
                        <span
                          v-if="isSavingCategory(category.key)"
                          aria-hidden="true"
                          class="inline-flex"
                        >
                          <Icon
                            icon="mdi:loading"
                            class="animate-spin text-sm text-theme-primary/50"
                          />
                        </span>
                        <Switch
                          :checked="notificationCategoryEnabled(category.key)"
                          :aria-label="
                            notificationCategoryEnabled(category.key)
                              ? `Disable ${category.label}`
                              : `Enable ${category.label}`
                          "
                          @update:checked="
                            (next: boolean) => toggleNotificationCategory(category.key, next)
                          "
                        />
                      </div>
                    </Label>
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="gameplay" class="flex flex-col gap-4">
                <Card>
                  <CardHeader>
                    <CardTitle class="flex items-center gap-2 text-xl font-bold text-theme-primary">
                      <Icon icon="mdi:pause-circle-outline" class="text-xl" />
                      Incident preparation
                    </CardTitle>
                    <CardDescription
                      >Applies across your vaults. Take a moment to prepare before the fighting
                      starts.</CardDescription
                    >
                  </CardHeader>
                  <CardContent>
                    <Label class="setting-row cursor-pointer">
                      <div class="setting-info">
                        <h4 class="setting-label">Automatically pause when an incident starts</h4>
                        <p class="setting-description">
                          Assign responders, then resume with the vault controls.
                        </p>
                      </div>
                      <Switch
                        :checked="pauseOnIncident"
                        :disabled="savingIncidentPause || !profileStore.profile"
                        aria-label="Automatically pause when an incident starts"
                        @update:checked="setPauseOnIncident"
                      />
                    </Label>
                  </CardContent>
                </Card>

                <!-- Vault guide -->
                <Card>
                  <CardHeader>
                    <CardTitle class="flex items-center gap-2 text-xl font-bold text-theme-primary">
                      <Icon icon="mdi:map-marker-path" class="text-xl" />
                      Vault Guide
                    </CardTitle>
                    <CardDescription>
                      The guide walks a vault through its first steps. Steps you already claimed
                      stay claimed, so replay covers the ones still open.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div class="setting-row">
                      <div class="setting-info">
                        <h4 class="setting-label">Resume the guide</h4>
                        <p class="setting-description">
                          Brings back a guide you skipped, keeping every step you already finished.
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        :disabled="!currentVaultId"
                        @click="resumeGuideForVault"
                      >
                        Resume
                      </Button>
                    </div>
                    <div class="setting-row">
                      <div class="setting-info">
                        <h4 class="setting-label">Replay orientation</h4>
                        <p class="setting-description">
                          Replays the orientation explanations. Steps you already claimed stay
                          claimed.
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        :disabled="!currentVaultId"
                        @click="replayGuideForVault"
                      >
                        Replay
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vault-layout {
  display: flex;
  min-height: 100vh;
}

.main-content {
  flex: 1;
  margin-left: 240px;
  transition: margin-left 0.3s ease;
  font-weight: 700;
}

.main-content.collapsed {
  margin-left: 60px;
}

/* Subsection labels inside grouped cards */
.subsection-label {
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.1em;
  color: var(--color-theme-accent);
  margin-bottom: 0.5rem;
}

/* Settings Rows */
.setting-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1.5rem;
  padding: 1rem 0;
  border-bottom: 1px solid color-mix(in srgb, var(--color-theme-primary) 10%, transparent);
}

.setting-row:last-child {
  border-bottom: none;
}

.setting-info {
  flex: 1;
}

.setting-label {
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-theme-primary);
  margin-bottom: 0.125rem;
}

.setting-description {
  font-size: 0.875rem;
  color: color-mix(in srgb, var(--color-theme-primary) 60%, transparent);
}

/* Glow Controls */
.glow-controls {
  display: flex;
  gap: 0.5rem;
}

:deep(.glow-option) {
  padding: 0.5rem 1rem;
  background: rgba(0, 0, 0, 0.3);
  border: 2px solid var(--color-theme-primary);
  color: var(--color-theme-primary);
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.3s ease;
  font-size: 0.875rem;
  font-weight: 600;
}

:deep(.glow-option:hover) {
  background: rgba(0, 0, 0, 0.5);
  box-shadow: 0 0 10px var(--color-theme-glow);
}

:deep(.glow-option[aria-pressed='true']) {
  background: var(--color-theme-primary);
  color: var(--color-terminal-background);
}

/* Glow Demo */
.glow-demo {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.75rem;
  background: rgba(0, 0, 0, 0.5);
  border: 1px solid var(--color-theme-glow);
  border-radius: 4px;
}

.demo-label {
  font-size: 0.75rem;
  color: color-mix(in srgb, var(--color-theme-primary) 60%, transparent);
  text-transform: uppercase;
}

.demo-text {
  font-size: 1.125rem;
  font-weight: 700;
  letter-spacing: 0.05em;
}

@media (max-width: 768px) {
  .main-content {
    margin-left: 0;
  }

  .main-content.collapsed {
    margin-left: 0;
  }

  .glow-controls {
    flex-direction: column;
    width: 100%;
  }

  .glow-option {
    width: 100%;
  }
}
</style>
