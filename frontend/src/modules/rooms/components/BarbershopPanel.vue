<script setup lang="ts">
import { hairChoices, portraitCut } from '@fallout/rigby2d/hair'
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import { Input } from '@/core/components/ui/input'
import RoomPreviewSection from './RoomPreviewSection.vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { useToast } from '@/core/composables/useToast'
import { useSound } from '@/core/composables/useSound'
import { getErrorMessage, handleStoreError } from '@/core/utils/errorHandler'
import { useAuthStore } from '@/modules/auth/stores/auth'
import DwellerAgeBadge from '@/modules/dwellers/components/DwellerAgeBadge.vue'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import {
  formatIdentityLabel,
  getDwellerDisplayName,
  type DwellerShort,
} from '@/modules/dwellers/models/dweller'
import { exclusionReason } from '@/modules/dwellers/models/eligibility'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import type { Room } from '../models/room'
import type { RoomMainAction } from '../models/roomParts'
import { useRoomStore } from '../stores/room'
import {
  BARBERSHOP_HAIR_COLORS,
  BARBERSHOP_SKIN_TONES,
  dyeLabels,
  legendaryHair,
  type HairCut,
  humanPortraitVariantUrls,
  normalizeHairColor,
  normalizeSkinTone,
  type BarbershopStatus,
} from '../models/barbershop'
import { barbershopApi } from '../api/barbershop'
import { useVaultStore } from '@/modules/vault/stores/vault'

const vaultStore = useVaultStore()

const props = defineProps<{
  room: Room
  vaultId: string
  roomImageUrl?: string | null
}>()

const emit = defineEmits<{ changed: []; viewDweller: [dwellerId: string] }>()

const authStore = useAuthStore()
const { filter: filterStore, generation } = useDwellerStore()
const roomStore = useRoomStore()
const toast = useToast()
const { playSound } = useSound()

const token = computed(() => (typeof authStore.token === 'string' ? authStore.token : ''))

const status = ref<BarbershopStatus | null>(null)
const isLoadingStatus = ref(false)
const clientId = ref<string | null>(null)
const picking = ref(false)
const search = ref('')
const pickerLoading = ref(false)
const pickerError = ref<string | null>(null)
const picker = ref<HTMLElement | null>(null)
let statusRequest = 0
let contextVersion = 0
onScopeDispose(() => {
  contextVersion += 1
  statusRequest += 1
})
const skinTone = ref<string>('Pale')
const hairColor = ref<string>('Brown')
const saving = ref(false)
const generating = ref(false)
const inlineError = ref<string | null>(null)
const portraitVersion = ref(0)

const SKIN_SWATCH_CLASS: Record<string, string> = {
  Pale: 'bg-theme-primary/10',
  Tan: 'bg-theme-primary/30',
  Brown: 'bg-theme-primary/60',
  Ebony: 'bg-theme-primary/90',
}

const HAIR_SWATCH_CLASS: Record<string, string> = {
  Blonde: 'bg-theme-primary/20',
  Brunette: 'bg-theme-primary/40',
  Black: 'bg-terminal-background',
  Brown: 'bg-theme-primary/60',
  Red: 'bg-theme-primary/80',
  Gray: 'bg-theme-primary/30',
  Violet: 'bg-linear-to-br from-dye-violet to-dye-magenta',
  Aurora: 'bg-linear-to-br from-dye-blue via-dye-teal to-dye-green',
}

const swatchClass = (map: Record<string, string>, value: string): string =>
  map[value] ?? 'bg-theme-primary/30'

// The client only visits: they keep their job, so anyone in the vault can take the chair.
const clients = computed(() =>
  filterStore.allDwellers.filter((dweller) => !exclusionReason(dweller, 'barbershop-client'))
)
const selectedDweller = computed(
  () => clients.value.find((dweller) => dweller.id === clientId.value) ?? null
)

const currentSkinTone = computed(() =>
  normalizeSkinTone(selectedDweller.value?.visual_attributes?.skin_tone)
)

const currentHairColor = computed(() =>
  normalizeHairColor(
    selectedDweller.value?.visual_attributes?.hair_color,
    selectedDweller.value?.age_group
  )
)

const skinChanged = computed(
  () => !!selectedDweller.value && skinTone.value !== currentSkinTone.value
)
const hairCut = ref<HairCut>('none')
const legend = computed(() => legendaryHair(selectedDweller.value?.thumbnail_url))
const cutSex = computed(
  () =>
    legend.value?.sex ??
    (selectedDweller.value?.is_default_portrait
      ? selectedDweller.value.gender?.toLowerCase()
      : undefined)
)
const savedCut = computed(
  () => (portraitCut(selectedDweller.value?.thumbnail_url) as HairCut | undefined) ?? 'none'
)
const tinted = ref(false)
const cutChanged = computed(
  () =>
    hairCut.value !== savedCut.value ||
    (!tinted.value && !!legend.value?.tinted && !dyeLabels[hairColor.value])
)
const swatchActive = computed(
  () => hairCut.value === 'none' && (!legend.value || tinted.value || !!dyeLabels[hairColor.value])
)
function chooseCut(cut: HairCut) {
  tinted.value = false
  hairCut.value = cut
  hairColor.value =
    (cut !== 'none' || legend.value) && dyeLabels[currentHairColor.value]
      ? 'Brown'
      : currentHairColor.value
}
function chooseColor(color: string) {
  hairCut.value = 'none'
  tinted.value = !!legend.value && !dyeLabels[color]
  hairColor.value = color
}
const hairChanged = computed(
  () =>
    !!selectedDweller.value &&
    (cutChanged.value ||
      tinted.value !== !!legend.value?.tinted ||
      hairColor.value !== currentHairColor.value)
)
const hasAppearanceChange = computed(() => skinChanged.value || hairChanged.value)

const hairFee = computed(
  () =>
    (status.value?.hair_fee ?? 0) +
    (dyeLabels[hairColor.value] ? (status.value?.dye_surcharge ?? 0) : 0)
)
const changeFee = computed(() => {
  if (!status.value) return 0
  return (skinChanged.value ? status.value.skin_fee : 0) + (hairChanged.value ? hairFee.value : 0)
})

const isElder = computed(() => selectedDweller.value?.age_group === 'elder')
const isDefaultPortrait = computed(() => selectedDweller.value?.is_default_portrait === true)

const skinToneOptions = computed(() => {
  const source = status.value?.skin_tones?.length ? status.value.skin_tones : BARBERSHOP_SKIN_TONES
  return [...new Set(source.map((tone) => normalizeSkinTone(tone)))]
})

const legendaryUrl = computed(() =>
  legend.value?.preview(hairColor.value, hairCut.value, tinted.value)
)
const hairColorOptions = computed(() => {
  if (
    !legend.value &&
    selectedDweller.value?.thumbnail_url?.startsWith('/static/legendary_dweller_images/')
  )
    return []
  const source = status.value?.hair_colors?.length
    ? status.value.hair_colors
    : BARBERSHOP_HAIR_COLORS
  return [...new Set(source.map((color) => normalizeHairColor(color, 'adult')))].filter(
    (color) =>
      !dyeLabels[color] || (!isElder.value && (isDefaultPortrait.value || legendaryUrl.value))
  )
})

const variantUrls = computed(() => {
  const dweller = selectedDweller.value
  if (!dweller || !isDefaultPortrait.value) return null
  return humanPortraitVariantUrls(
    dweller.gender,
    dweller.age_group,
    skinTone.value,
    hairColor.value,
    hairCut.value
  )
})

function withCacheBust(url: string | null | undefined, version: number): string | null {
  if (!url) return null
  if (version <= 0) return url
  return `${url}${url.includes('?') ? '&' : '?'}v=${version}`
}

const customPortraitUrl = computed(() =>
  withCacheBust(legendaryUrl.value ?? selectedDweller.value?.thumbnail_url, portraitVersion.value)
)

const previewImageUrl = computed(() =>
  isDefaultPortrait.value
    ? (variantUrls.value?.imageUrl ?? selectedDweller.value?.thumbnail_url ?? null)
    : customPortraitUrl.value
)

const previewThumbnailUrl = computed(() =>
  isDefaultPortrait.value
    ? (variantUrls.value?.thumbnailUrl ?? selectedDweller.value?.thumbnail_url ?? null)
    : customPortraitUrl.value
)

const previewClient = computed(() => {
  const client = selectedDweller.value
  if (!client || !hasAppearanceChange.value || !(legendaryUrl.value || variantUrls.value))
    return client
  const preview = { ...client, thumbnail_url: previewThumbnailUrl.value }
  if (variantUrls.value) {
    preview.visual_attributes = {
      ...client.visual_attributes,
      skin_tone: skinTone.value,
      hair_color: hairColor.value,
      hair_style: cutChanged.value ? hairCut.value : client.visual_attributes?.hair_style,
    }
  }
  return preview
})

const capsSufficient = computed(() => (status.value?.vault_caps ?? 0) >= changeFee.value)

const busy = computed(() => saving.value || generating.value)
const canSave = computed(
  () =>
    !!status.value &&
    !!selectedDweller.value &&
    hasAppearanceChange.value &&
    !busy.value &&
    capsSufficient.value
)
const canRegenerate = computed(() => !!status.value && !!selectedDweller.value && !busy.value)

watch(
  () => selectedDweller.value?.id,
  () => {
    const dweller = selectedDweller.value
    if (!dweller) return
    tinted.value = !!legend.value?.tinted
    hairCut.value = savedCut.value
    skinTone.value = normalizeSkinTone(dweller.visual_attributes?.skin_tone)
    hairColor.value =
      dweller.age_group === 'elder'
        ? 'Gray'
        : normalizeHairColor(dweller.visual_attributes?.hair_color, dweller.age_group)
    portraitVersion.value = 0
    inlineError.value = null
  },
  { immediate: true }
)

async function loadStatus(): Promise<void> {
  const request = ++statusRequest
  const roomId = props.room.id
  const authToken = token.value
  if (!roomId || !authToken) return
  isLoadingStatus.value = true
  try {
    const result = await barbershopApi.getStatus(roomId)
    if (request !== statusRequest) return
    status.value = result
  } catch (error) {
    if (request !== statusRequest) return
    status.value = null
    inlineError.value = handleStoreError(error, 'Failed to load the Barbershop')
  } finally {
    if (request === statusRequest) isLoadingStatus.value = false
  }
}

function reload(): void {
  inlineError.value = null
  void loadStatus()
}

watch(
  [() => props.room.id, () => props.vaultId, () => authStore.user?.id ?? null],
  () => {
    contextVersion += 1
    status.value = null
    isLoadingStatus.value = false
    saving.value = false
    generating.value = false
    picking.value = false
    pickerLoading.value = false
    pickerError.value = null
    clientId.value = null
    reload()
  },
  { immediate: true }
)

function patchPortraitSnapshot(
  dwellerId: string,
  thumbnailUrl: string | null | undefined,
  isDefaultPortrait: boolean | undefined,
  visualAttributes?: DwellerShort['visual_attributes']
): void {
  const update = (list: DwellerShort[]) => {
    const index = list.findIndex((dweller) => dweller.id === dwellerId)
    const entry = list[index]
    if (!entry) return
    list[index] = {
      ...entry,
      thumbnail_url: thumbnailUrl ?? null,
      ...(isDefaultPortrait === undefined ? {} : { is_default_portrait: isDefaultPortrait }),
      ...(visualAttributes === undefined ? {} : { visual_attributes: visualAttributes }),
    }
  }
  update(filterStore.allDwellers)
  update(filterStore.dwellers)
}

const options = computed(() => {
  const query = search.value.trim().toLowerCase()
  return clients.value.filter((entry) => getDwellerDisplayName(entry).toLowerCase().includes(query))
})
const jobOf = (dweller: DwellerShort) =>
  roomStore.rooms.find((room) => room.id === dweller.room_id)?.name ?? 'No job'
const chairId = computed(() => `barbershop-${props.room.id}-client`)
async function openPicker(): Promise<void> {
  picking.value = true
  search.value = ''
  pickerError.value = null
  pickerLoading.value = true
  const version = contextVersion
  await nextTick()
  picker.value?.querySelector('input')?.focus()
  try {
    await filterStore.fetchAllDwellers(props.vaultId, true)
  } catch (error) {
    if (version === contextVersion)
      pickerError.value = getErrorMessage(error, 'Could not load dwellers')
  } finally {
    if (version === contextVersion) pickerLoading.value = false
  }
}
async function leavePicker(chosen?: string): Promise<void> {
  if (chosen) clientId.value = chosen
  picking.value = false
  await nextTick()
  document.getElementById(chairId.value)?.focus()
}
async function clearChair(): Promise<void> {
  if (busy.value) return
  clientId.value = null
  await nextTick()
  document.getElementById(chairId.value)?.focus()
}

async function handleSave(): Promise<void> {
  const dweller = selectedDweller.value
  const current = status.value
  if (!dweller || !current || !canSave.value) return

  const version = contextVersion
  const vaultId = props.vaultId
  const generation = vaultStore.currentSessionGeneration()
  saving.value = true
  inlineError.value = null
  try {
    const response = await barbershopApi.changeAppearance(props.room.id, dweller.id, {
      skin_tone: skinTone.value,
      hair_color: hairColor.value,
      ...(tinted.value ? { tint_hair: true } : cutChanged.value ? { hair_cut: hairCut.value } : {}),
    })
    if (vaultStore.currentSessionGeneration() === generation) {
      vaultStore.applyCaps(vaultId, response.remaining_caps)
    }
    if (version !== contextVersion) return
    filterStore.detailedDwellers[dweller.id] = response.dweller
    patchPortraitSnapshot(
      dweller.id,
      response.dweller.thumbnail_url,
      response.dweller.is_default_portrait,
      response.dweller.visual_attributes as DwellerShort['visual_attributes']
    )
    status.value = { ...current, vault_caps: response.remaining_caps }
    emit('changed')
    toast.success(`${getDwellerDisplayName(dweller)} has a new look.`)
    if (vaultStore.currentSessionGeneration() === generation) {
      playSound('barbershopConfirm', 'ui')
    }
    if (!response.portrait_updated) {
      toast.info('Custom portrait kept. Only skin tone and hair color changed.')
    }
  } catch (error) {
    if (version === contextVersion)
      inlineError.value = handleStoreError(error, 'Failed to change appearance')
  } finally {
    if (version === contextVersion) saving.value = false
  }
}

async function handleRegenerate(): Promise<void> {
  const dweller = selectedDweller.value
  if (!dweller || !canRegenerate.value) return

  const version = contextVersion
  generating.value = true
  inlineError.value = null
  try {
    const generated = await generation.generateDwellerPortrait(dweller.id)
    if (!generated || version !== contextVersion) return
    const refreshed = await filterStore.fetchDwellerDetails(dweller.id, true)
    if (version !== contextVersion) return
    const updated = refreshed ?? generated
    filterStore.detailedDwellers[dweller.id] = updated
    patchPortraitSnapshot(dweller.id, updated.thumbnail_url, updated.is_default_portrait)
    if (!legend.value) {
      hairCut.value = 'none'
      tinted.value = false
    }
    portraitVersion.value += 1
    emit('changed')
  } catch (error) {
    if (version === contextVersion)
      inlineError.value = handleStoreError(error, 'Failed to regenerate the portrait')
  } finally {
    if (version === contextVersion) generating.value = false
  }
}

defineExpose({
  mainAction: computed<RoomMainAction | null>(() => {
    // Choosing someone else: saving now would charge for the client still in the chair.
    if (picking.value) return null
    if (!selectedDweller.value)
      return {
        label: 'Choose a client',
        icon: 'mdi:account-plus',
        disabled: false,
        run: openPicker,
      }
    return {
      label: saving.value
        ? 'Saving…'
        : hasAppearanceChange.value
          ? `Save appearance (${changeFee.value} caps)`
          : 'No changes to save',
      icon: 'mdi:content-save-outline',
      disabled: !canSave.value,
      run: handleSave,
    }
  }),
})
</script>

<template>
  <section
    class="barbershop-panel flex min-h-0 flex-1 flex-col gap-3"
    aria-label="Barbershop appearance studio"
  >
    <RoomPreviewSection
      class="shrink-0"
      :room-name="room.name"
      :room-tier="room.tier"
      :image-url="room.image_url ?? null"
      :room-image-url="roomImageUrl ?? null"
      :room-units="room.size ?? room.size_min ?? 3"
      :dweller-capacity="0"
      :assigned-dwellers="[]"
      :client-slot="previewClient"
      :assign-enabled="!busy"
      :client-slot-id="chairId"
      @activate="emit('viewDweller', $event)"
      @assign-client="openPicker()"
      @unassign="clearChair()"
    />
    <div
      class="flex min-h-48 flex-1 basis-[clamp(20rem,38dvh,30rem)] flex-col gap-3 overflow-y-auto overscroll-contain"
    >
      <section
        v-if="picking"
        ref="picker"
        aria-label="Choose client"
        class="flex flex-col gap-2 rounded border border-theme-primary/30 bg-surface-sunken p-3"
        @keydown.esc.prevent.stop="leavePicker()"
      >
        <div class="flex items-center gap-2">
          <label class="min-w-0 flex-1 text-xs text-muted-foreground"
            >Choose a client<Input v-model="search" type="search" placeholder="Search dwellers…"
          /></label>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Close client list"
            @click="leavePicker()"
            ><Icon icon="lucide:x"
          /></Button>
        </div>
        <p class="text-xs text-muted-foreground">
          Adult and elder humans and Gen-3 synths. They keep their job.
        </p>
        <div class="grid gap-1 sm:grid-cols-2">
          <!-- @vue-ignore -->
          <Button
            v-for="candidate in options"
            :key="candidate.id"
            variant="ghost"
            data-testid="barbershop-client-option"
            :data-dweller-id="candidate.id"
            class="h-auto min-w-0 justify-start gap-2 whitespace-normal p-2 text-left"
            @click="leavePicker(candidate.id)"
          >
            <DwellerPortrait
              :resident="candidate"
              :thumbnail-url="candidate.thumbnail_url"
              :alt="getDwellerDisplayName(candidate)"
              prefer-thumbnail
              image-class="size-9 shrink-0 rounded object-cover"
              fallback-class="size-9 shrink-0"
            />
            <span class="flex min-w-0 flex-col"
              ><span class="truncate text-xs">{{ getDwellerDisplayName(candidate) }}</span
              ><span class="text-xs text-muted-foreground">{{ jobOf(candidate) }}</span></span
            >
          </Button>
        </div>
        <div
          v-if="pickerError"
          role="alert"
          class="flex items-center justify-between gap-2 text-xs text-danger"
        >
          {{ pickerError
          }}<Button variant="outline" size="xs" @click="openPicker()">Retry dwellers</Button>
        </div>
        <p v-else-if="!options.length" role="status" class="text-xs text-muted-foreground">
          {{
            pickerLoading
              ? 'Loading dwellers…'
              : search.trim()
                ? 'No clients match this search.'
                : 'Nobody in the vault can take the chair now.'
          }}
        </p>
      </section>

      <dl class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <!-- @vue-ignore -->
        <div
          v-for="[label, value, id] in [
            ['Skin change', status?.skin_fee, 'skin-fee'],
            ['Hair change', status?.hair_fee, 'hair-fee'],
            ['You have', status?.vault_caps, 'caps'],
          ]"
          :key="id"
          class="flex gap-1"
        >
          <dt>{{ label }}</dt>
          <!-- @vue-ignore -->
          <dd class="font-bold text-theme-primary" :data-testid="`barbershop-${id}`">
            {{ value ?? '—' }}{{ value === undefined ? '' : ' caps' }}
          </dd>
        </div>
      </dl>

      <!-- @vue-ignore -->
      <p
        v-if="!status && isLoadingStatus"
        class="text-xs text-theme-primary/60"
        data-testid="barbershop-loading"
      >
        Reading Barbershop records…
      </p>

      <!-- @vue-ignore -->
      <div
        v-if="inlineError"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-2 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
        data-testid="barbershop-error"
      >
        <span>{{ inlineError }}</span>
        <!-- @vue-ignore -->
        <Button
          type="button"
          variant="outline"
          size="xs"
          class="border-danger/40 text-danger hover:bg-danger/10"
          data-testid="barbershop-retry"
          @click="reload"
        >
          Retry
        </Button>
      </div>

      <p v-if="status && !selectedDweller && !picking" class="text-sm text-theme-primary">
        Take a seat: choose a client to change their skin tone or hair.
      </p>

      <!-- @vue-ignore -->
      <div
        v-if="status && selectedDweller && !picking"
        class="flex flex-col gap-3 sm:flex-row"
        data-testid="barbershop-workspace"
      >
        <div class="flex min-w-0 items-start gap-3 sm:w-40 sm:shrink-0 sm:flex-col">
          <div
            class="flex h-28 w-24 shrink-0 items-center justify-center overflow-hidden rounded border border-theme-primary/25 bg-surface-sunken sm:h-40 sm:w-full"
          >
            <!-- @vue-ignore -->
            <div data-testid="barbershop-portrait" class="h-full w-full">
              <DwellerPortrait
                :resident="previewClient"
                :image-url="previewImageUrl"
                :thumbnail-url="previewThumbnailUrl"
                :alt="`${getDwellerDisplayName(selectedDweller)} preview`"
                :prefer-thumbnail="!isDefaultPortrait"
                image-class="h-full w-full object-contain"
                fallback-class="h-16 w-16 text-theme-primary/40"
              />
            </div>
          </div>

          <div class="flex min-w-0 flex-1 flex-col gap-0.5 text-xs">
            <p class="truncate font-semibold text-theme-primary">
              {{ getDwellerDisplayName(selectedDweller) }}
            </p>
            <p class="text-[0.7rem] text-theme-primary/60">
              {{ formatIdentityLabel(skinTone) }} skin ·
              {{
                legend && !swatchActive && hairCut === 'none'
                  ? 'Original hair'
                  : hairCut !== 'none'
                    ? hairChoices(cutSex)[hairCut]
                    : (dyeLabels[hairColor] ?? formatIdentityLabel(hairColor)) + ' hair'
              }}
            </p>
            <p
              v-if="!isElder && (cutSex || !isDefaultPortrait)"
              class="text-[0.65rem] text-theme-primary/55"
            >
              {{
                cutSex
                  ? 'Raider cuts include their own color. Picking a color restores the original cut.'
                  : 'Custom portrait preserved when saving.'
              }}
            </p>
          </div>
        </div>

        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <div class="flex flex-col gap-2" role="group" aria-label="Skin tone">
            <h4 class="text-xs font-semibold tracking-wider text-theme-primary/70 uppercase">
              Skin tone
            </h4>
            <div class="flex flex-wrap gap-1.5">
              <!-- @vue-ignore -->
              <Button
                v-for="tone in skinToneOptions"
                :key="tone"
                type="button"
                variant="outline"
                size="xs"
                class="gap-1.5 border-theme-primary/25 bg-surface-sunken text-xs text-theme-primary hover:bg-theme-primary/10"
                :class="{ 'border-theme-primary bg-theme-primary/15': skinTone === tone }"
                :aria-pressed="skinTone === tone"
                data-testid="barbershop-skin-swatch"
                :data-value="tone"
                @click="skinTone = tone"
              >
                <span
                  class="h-3 w-3 rounded-full border border-theme-primary/50"
                  :class="swatchClass(SKIN_SWATCH_CLASS, tone)"
                  aria-hidden="true"
                />
                {{ formatIdentityLabel(tone) }}
              </Button>
            </div>
          </div>

          <div
            v-if="cutSex && !isElder"
            class="flex flex-col gap-2"
            role="group"
            aria-label="Haircut"
          >
            <h4 class="text-xs font-semibold tracking-wider text-theme-primary/70 uppercase">
              Haircut
            </h4>
            <div class="flex flex-wrap gap-1.5">
              <Button
                v-for="(label, cut) in hairChoices(cutSex)"
                :key="cut"
                type="button"
                variant="outline"
                size="xs"
                class="border-theme-primary/25 bg-surface-sunken text-xs text-theme-primary hover:bg-theme-primary/10"
                :class="{
                  'border-theme-primary bg-theme-primary/15':
                    hairCut === cut && (!legend || !swatchActive),
                }"
                :aria-pressed="hairCut === cut && (!legend || !swatchActive)"
                :aria-label="label"
                @click="chooseCut(cut)"
              >
                {{ label }}
              </Button>
            </div>
          </div>

          <p v-if="!hairColorOptions.length" class="text-xs text-theme-primary/70">
            Hair changes unavailable for this portrait.
          </p>
          <div v-else class="flex flex-col gap-2" role="group" aria-label="Hair color">
            <div class="flex items-center justify-between gap-2">
              <h4 class="text-xs font-semibold tracking-wider text-theme-primary/70 uppercase">
                Hair color
              </h4>
              <span v-if="isElder" class="text-[0.65rem] text-theme-primary/55">
                Elders keep silver hair.
              </span>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <!-- @vue-ignore -->
              <Button
                v-for="hair in hairColorOptions"
                :key="hair"
                type="button"
                variant="outline"
                size="xs"
                class="gap-1.5 border-theme-primary/25 bg-surface-sunken text-xs text-theme-primary hover:bg-theme-primary/10"
                :class="{
                  'border-theme-primary bg-theme-primary/15': swatchActive && hairColor === hair,
                }"
                :aria-pressed="swatchActive && hairColor === hair"
                :disabled="isElder"
                data-testid="barbershop-hair-swatch"
                :data-value="hair"
                @click="chooseColor(hair)"
              >
                <span
                  class="h-3 w-3 rounded-full border border-theme-primary/50"
                  :class="swatchClass(HAIR_SWATCH_CLASS, hair)"
                  aria-hidden="true"
                />
                {{ dyeLabels[hair] ?? formatIdentityLabel(hair) }}
                <span v-if="dyeLabels[hair] && status?.dye_surcharge" class="text-theme-primary/70"
                  >+{{ status.dye_surcharge }}</span
                >
              </Button>
            </div>
          </div>

          <div
            class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-theme-primary/15 pt-2 text-xs"
          >
            <span class="text-theme-primary/60">
              <span class="tracking-wider uppercase">Change</span>
              <span class="ml-1 text-[0.7rem]">
                Skin {{ skinChanged ? `+${status?.skin_fee ?? 0}` : '—' }} · Hair
                {{ hairChanged ? `+${hairFee}` : '—' }}
              </span>
            </span>
            <!-- @vue-ignore -->
            <span class="text-sm font-bold text-theme-primary" data-testid="barbershop-change-fee">
              {{ changeFee }} caps
            </span>
          </div>
          <p v-if="!hasAppearanceChange" class="text-[0.7rem] text-theme-primary/55">
            Choose a new look to enable saving.
          </p>

          <!-- @vue-ignore -->
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="self-start border-theme-primary/40 text-theme-primary hover:bg-theme-primary/10"
            :disabled="!canRegenerate || generating"
            data-testid="barbershop-regenerate"
            @click="handleRegenerate"
          >
            <Icon icon="mdi:auto-fix" class="h-4 w-4" :ariaHidden="true" />
            {{
              generating
                ? 'Regenerating…'
                : isDefaultPortrait
                  ? 'Generate custom portrait'
                  : 'Regenerate custom portrait'
            }}
          </Button>

          <!-- @vue-ignore -->
          <p
            v-if="hasAppearanceChange && !capsSufficient"
            class="text-[0.7rem] text-warning"
            data-testid="barbershop-insufficient-caps"
          >
            This change costs {{ changeFee }} caps, but the vault holds
            {{ status?.vault_caps ?? 0 }}.
          </p>
        </div>
      </div>
    </div>
  </section>
</template>
