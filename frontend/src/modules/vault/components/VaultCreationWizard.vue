<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Alert, AlertDescription } from '@/core/components/ui/alert'
import { Button } from '@/core/components/ui/button'
import { Label } from '@/core/components/ui/label'
import { Switch } from '@/core/components/ui/switch'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/core/components/ui/card'
import { ToggleGroup, ToggleGroupItem } from '@/core/components/ui/toggle-group'
import VaultDoorDisplay from './VaultDoorDisplay.vue'
import VaultNumberField from './VaultNumberField.vue'
import { parseVaultNumber, type VaultNumberData } from '../schemas/vault'
import type { VaultScenarioOption } from '../stores/vault'
import { useSound } from '@/core/composables/useSound'
import { useVisualEffects } from '@/core/composables/useVisualEffects'

const props = withDefaults(
  defineProps<{
    creating: boolean
    scenarios?: VaultScenarioOption[]
    reservedNumbers?: number[]
  }>(),
  { scenarios: () => [], reservedNumbers: () => [] }
)
const emit = defineEmits<{ create: [options: VaultNumberData] }>()
const { playSound } = useSound()
const { glowClass } = useVisualEffects()
const steps = ['Vault number', 'Setup', 'Review']
const step = ref(0)
const number = ref('')
const vaultMode = ref<VaultNumberData['vaultMode']>('standard')
const ordinaryBoosted = ref(false)
const selectedScenarioKey = ref<string>()
const enteredNumber = computed(() => {
  try {
    return parseVaultNumber(number.value)
  } catch {
    return undefined // VaultNumberField owns validation messages while typing.
  }
})
const matchingScenario = computed(
  () => props.scenarios.find((scenario) => scenario.number === enteredNumber.value) ?? null
)
const experiments = computed(() => props.scenarios.filter((scenario) => !scenario.expedition))
const selectedScenario = computed(() =>
  matchingScenario.value?.key === selectedScenarioKey.value ? matchingScenario.value : null
)
const preview = ref<VaultScenarioOption>()
const briefing = computed(() =>
  step.value === 0 ? (preview.value ?? selectedScenario.value) : selectedScenario.value
)
const doorNumber = computed(() =>
  (briefing.value?.number ?? enteredNumber.value)?.toString().padStart(3, '0')
)
const spinWithSound = ref(false)
watch(preview, () => {
  spinWithSound.value = false
})
const numberField = ref<InstanceType<typeof VaultNumberField> | null>(null)
const title = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)
const isSurvival = computed(() => vaultMode.value === 'survival')
const boosted = computed(
  () => !isSurvival.value && (selectedScenario.value?.default_boosted ?? ordinaryBoosted.value)
)

function updateNumber(value: string) {
  preview.value = undefined
  spinWithSound.value = true
  number.value = String(value)
  if (!selectedScenario.value) selectedScenarioKey.value = undefined
}

function chooseExperiment(scenario: VaultScenarioOption) {
  number.value = String(scenario.number)
  selectedScenarioKey.value = scenario.key
  step.value = 1
}

const modes = [
  {
    value: 'standard',
    label: 'Standard',
    icon: 'mdi:shield-check-outline',
    description: 'Recommended for your first vault. Fallen dwellers can be revived with caps.',
  },
  {
    value: 'survival',
    label: 'Survival',
    icon: 'mdi:skull-outline',
    description: 'Deaths are permanent. Every staffing and expedition decision carries more risk.',
  },
] as const

const modeDetails = computed(() => modes.find((mode) => mode.value === vaultMode.value)!)
const boostBenefits =
  'Extra caps and supplies, legendary dwellers, an Overseer’s Office, workshops and staffed training rooms.'

function toggleBoost(enabled: boolean) {
  ordinaryBoosted.value = enabled
  if (enabled) playSound('upgrade')
}

function selectMode(value: unknown) {
  if (value !== 'standard' && value !== 'survival') return
  vaultMode.value = value
}

async function focusStep() {
  spinWithSound.value = false
  preview.value = undefined
  await nextTick()
  if (step.value === 0) numberField.value?.focus()
  else {
    title.value?.scrollIntoView({ block: 'nearest' })
    heading.value?.focus({ preventScroll: true })
  }
}
onMounted(focusStep)
watch(step, (current, _, onCleanup) => {
  void focusStep()
  if (current !== steps.length - 1) return
  // Let the global button click finish before the review sheet lands.
  const timer = setTimeout(() => playSound('cardDrop'), 300)
  onCleanup(() => clearTimeout(timer))
})

function advance() {
  if (props.creating) return
  if (step.value === 0 && !numberField.value?.isValid()) return
  if (step.value < steps.length - 1) {
    step.value++
    return
  }
  const payload: VaultNumberData = {
    number: parseVaultNumber(number.value),
    boosted: boosted.value,
    vaultMode: vaultMode.value,
  }
  if (selectedScenario.value) payload.scenario = selectedScenario.value.key
  emit('create', payload)
}
</script>

<template>
  <Card class="w-full max-w-4xl gap-0 overflow-clip border border-theme-primary/30 bg-surface py-0">
    <CardHeader
      class="gap-2 border-b border-theme-primary/20 pt-4 pb-0 [@media(max-height:760px)]:pt-1"
    >
      <div class="flex items-center justify-between gap-3 [@media(max-height:760px)]:sr-only">
        <CardTitle class="text-2xl font-bold" :class="glowClass"
          ><h2 ref="title" class="scroll-mt-28">Create New Vault</h2></CardTitle
        >
        <span class="text-xs tracking-widest text-theme-primary/70"
          >VAULT-TEC // COMMISSIONING</span
        >
      </div>
      <ol aria-label="Vault setup progress" class="grid grid-cols-3 gap-2">
        <li
          v-for="(label, index) in steps"
          :key="label"
          :aria-current="index === step ? 'step' : undefined"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="h-auto w-full gap-2 whitespace-nowrap rounded-none border-b-2 px-1 py-2 text-xs"
            :class="
              index === step
                ? 'border-theme-primary text-theme-primary'
                : 'border-theme-primary/20 text-theme-primary/60'
            "
            :disabled="index > step || creating"
            @click="step = index"
          >
            <span aria-hidden="true" class="text-[0.65rem]">0{{ index + 1 }}</span>
            {{ label }}
          </Button>
        </li>
      </ol>
    </CardHeader>

    <div class="grid md:grid-cols-[.9fr_1.1fr]">
      <aside
        class="flex flex-col items-center justify-center gap-4 border-b border-theme-primary/20 bg-surface-sunken p-5 md:border-r md:border-b-0 md:p-6"
      >
        <VaultDoorDisplay
          class="hidden max-w-xs md:block [@media(max-height:550px)]:max-h-32"
          :number="doorNumber"
          :busy="creating"
          :boosted="boosted && !preview"
          @tick="spinWithSound && playSound('tabSwitch')"
          :survival="isSurvival"
          :experiment="!!briefing && !briefing.expedition"
        />
        <div
          :key="briefing?.key ?? step"
          class="w-full max-w-sm space-y-2 md:min-h-44 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
        >
          <template v-if="briefing">
            <p class="flex items-center gap-2 font-bold text-info">
              <Icon icon="mdi:flask-outline" class="shrink-0" aria-hidden="true" />{{
                briefing.title
              }}
            </p>
            <p class="text-sm leading-5 text-theme-primary/85">{{ briefing.description }}</p>
          </template>
          <template v-else-if="step === 0 && !boosted">
            <p class="font-bold">Your first shift</p>
            <p class="text-sm leading-5 text-theme-primary/85">
              Assign dwellers to keep the lights on, the diner stocked and the water clean. Check
              Objectives to earn your first recruit.
            </p>
          </template>
          <template v-else-if="boosted">
            <p class="flex items-center gap-2 font-bold text-pit-amber">
              <Icon icon="mdi:package-variant" aria-hidden="true" />Boosted Start
            </p>
            <p class="text-sm leading-5 text-theme-primary/85">{{ boostBenefits }}</p>
          </template>
          <template v-else>
            <p class="font-bold">
              Vault {{ doorNumber }} · {{ isSurvival ? 'Survival' : 'Standard' }}
            </p>
            <p class="text-sm leading-5 text-theme-primary/85">
              {{
                isSurvival
                  ? 'Every death is permanent. Keep medical supplies in reserve before sending anyone outside.'
                  : 'In your vault, start by checking power, food, and water. Open Objectives to earn your first recruit.'
              }}
            </p>
          </template>
        </div>
      </aside>
      <form
        class="flex min-w-0 flex-col"
        novalidate
        :aria-busy="creating"
        @submit.prevent="advance"
      >
        <CardContent
          :key="step"
          class="flex grow flex-col gap-3 py-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-2 motion-safe:duration-200"
        >
          <div>
            <h3
              ref="heading"
              tabindex="-1"
              class="text-lg font-bold text-theme-primary outline-none"
            >
              {{
                ['Choose your vault number', 'Choose your vault mode', 'Ready to open the doors?'][
                  step
                ]
              }}
            </h3>
            <p v-if="step === 0" class="mt-2 text-sm leading-6 text-theme-primary/65">
              Enter a vault number from 1 to 999 for a regular start. Recommended for your first
              vault.
            </p>
            <p v-else-if="step === 1" class="mt-2 text-sm leading-6 text-theme-primary/65">
              Choose whether dwellers can be revived.
            </p>
          </div>

          <template v-if="step === 0">
            <VaultNumberField
              ref="numberField"
              :model-value="number"
              :reserved="props.reservedNumbers"
              @update:model-value="updateNumber"
            />

            <fieldset v-if="experiments.length" class="border-t border-theme-primary/20 pt-4">
              <legend class="pr-2 text-xs font-bold tracking-widest text-theme-primary/70">
                EXPERIMENTAL STARTS
              </legend>
              <p class="mb-3 text-xs leading-5 text-theme-primary/80">
                Change recruitment, supplies or who governs. Pick an experiment to review its rules.
                You can opt out on the next screen.
              </p>
              <ul class="grid gap-1.5">
                <li
                  v-for="scenario in experiments"
                  :key="scenario.key"
                  @mouseenter="preview = scenario"
                  @mouseleave="preview = undefined"
                  @focusin="preview = scenario"
                  @focusout="preview = undefined"
                >
                  <Button
                    type="button"
                    variant="outline"
                    :aria-description="scenario.description"
                    class="h-auto w-full min-w-0 justify-start gap-2 whitespace-normal px-3 py-2 text-left text-xs"
                    :class="{
                      'border-info bg-info/10 text-info': preview?.key === scenario.key,
                    }"
                    @click="chooseExperiment(scenario)"
                  >
                    <Icon icon="mdi:flask-outline" class="shrink-0" :ariaHidden="true" />
                    <span>{{ scenario.title }}</span>
                    <span aria-hidden="true" class="ml-auto">›</span>
                  </Button>
                </li>
              </ul>
            </fieldset>
          </template>

          <template v-else-if="step === 1">
            <fieldset :disabled="creating" class="flex flex-col gap-3">
              <legend class="mb-3 text-xs font-bold tracking-widest text-theme-primary/70">
                VAULT MODE
              </legend>
              <ToggleGroup
                type="single"
                :model-value="vaultMode"
                :spacing="8"
                class="grid w-full grid-cols-1 gap-2"
                @update:model-value="selectMode"
              >
                <ToggleGroupItem
                  v-for="mode in modes"
                  :key="mode.value"
                  :value="mode.value"
                  class="h-auto w-full min-w-0 items-start gap-3 whitespace-normal rounded border border-theme-primary/20 p-4 text-left"
                  :class="
                    mode.value === 'survival'
                      ? 'data-[state=on]:border-warning data-[state=on]:bg-warning/10 data-[state=on]:text-warning'
                      : 'data-[state=on]:border-theme-primary data-[state=on]:bg-theme-primary/10'
                  "
                >
                  <Icon :icon="mode.icon" class="mt-0.5 shrink-0" />
                  <span class="flex min-w-0 flex-col gap-1">
                    <span class="font-semibold">{{ mode.label }}</span>
                    <span class="text-xs leading-5 opacity-80">{{ mode.description }}</span>
                  </span>
                </ToggleGroupItem>
              </ToggleGroup>
              <p class="flex items-start gap-2 text-xs leading-5 text-warning">
                <Icon icon="mdi:lock-outline" class="mt-0.5 shrink-0" />
                Vault mode cannot be changed later.
              </p>
            </fieldset>

            <fieldset v-if="matchingScenario" class="border-t border-theme-primary/20 pt-4">
              <legend class="sr-only">Scenario start</legend>
              <Label for="scenario-start" class="flex items-start gap-3 text-sm">
                <Switch
                  id="scenario-start"
                  :checked="Boolean(selectedScenario)"
                  :disabled="creating"
                  @update:checked="selectedScenarioKey = $event ? matchingScenario.key : undefined"
                  class="mt-1"
                />
                <span class="flex flex-col gap-1">
                  <span class="font-semibold"
                    >{{ matchingScenario.title }}
                    <span class="font-normal text-theme-primary/50">/ optional</span></span
                  >
                  <span class="text-xs leading-5 text-theme-primary/65">{{
                    selectedScenario
                      ? 'Switch off to keep this number with regular rules.'
                      : matchingScenario.description
                  }}</span>
                  <span
                    v-if="matchingScenario.expedition"
                    class="text-xs leading-5 text-theme-primary/65"
                    >Multi-room encounters are disabled for scenario starts.</span
                  >
                </span>
              </Label>
            </fieldset>

            <fieldset v-if="!selectedScenario" class="border-t border-theme-primary/20 pt-4">
              <legend class="sr-only">Starting point</legend>
              <Label for="boosted-start" class="flex items-start gap-3 text-sm">
                <Switch
                  id="boosted-start"
                  :checked="boosted"
                  :disabled="creating || isSurvival"
                  class="mt-1"
                  @update:checked="toggleBoost"
                />
                <span class="flex flex-col gap-1">
                  <span
                    class="flex items-center gap-2 font-semibold"
                    :class="{ 'text-pit-amber': boosted }"
                    ><Icon icon="mdi:package-variant" aria-hidden="true" /> Boosted Start</span
                  >
                  <span v-if="!isSurvival" class="text-xs leading-5 text-theme-primary/75">
                    {{ boosted ? 'Switch off to build from scratch.' : boostBenefits }}
                  </span>
                  <span v-if="isSurvival" class="text-xs text-warning">
                    Available in Standard mode.
                  </span>
                </span>
              </Label>
            </fieldset>
          </template>

          <template v-else>
            <div class="rounded border border-theme-primary/30 bg-surface-sunken px-4">
              <div
                class="flex items-center justify-between gap-3 border-b border-dashed border-theme-primary/30 py-3"
              >
                <p class="text-2xl font-bold tracking-wider" :class="glowClass">
                  Vault {{ doorNumber }}
                </p>
                <span
                  class="flex items-center gap-1.5 text-xs"
                  :class="isSurvival ? 'text-warning' : 'text-theme-primary/80'"
                >
                  <Icon icon="mdi:lock-outline" aria-hidden="true" />Mode locks on creation
                </span>
              </div>
              <dl class="divide-y divide-theme-primary/15">
                <div class="py-3">
                  <dt
                    class="flex items-center gap-2 font-semibold"
                    :class="{ 'text-warning': isSurvival }"
                  >
                    <Icon :icon="modeDetails.icon" aria-hidden="true" />{{ modeDetails.label }}
                  </dt>
                  <dd
                    class="mt-1 text-sm leading-5"
                    :class="isSurvival ? 'text-warning' : 'text-theme-primary/80'"
                  >
                    {{
                      isSurvival
                        ? 'Deaths are permanent in this vault.'
                        : 'Revive fallen dwellers with caps.'
                    }}
                  </dd>
                </div>
                <div class="py-3">
                  <dt
                    class="flex items-center gap-2 font-semibold"
                    :class="selectedScenario ? 'text-info' : boosted ? 'text-pit-amber' : ''"
                  >
                    <Icon
                      :icon="selectedScenario ? 'mdi:flask-outline' : 'mdi:package-variant'"
                      aria-hidden="true"
                    />
                    {{
                      selectedScenario?.title ?? (boosted ? 'Boosted Start' : 'Build from scratch')
                    }}
                  </dt>
                  <dd class="mt-1 text-sm leading-5 text-theme-primary/80">
                    <template v-if="selectedScenario?.expedition"
                      >Multi-room encounters are disabled.</template
                    >
                    <template v-else-if="selectedScenario"
                      >To keep this number without the experiment, go back and switch it
                      off.</template
                    >
                    <template v-else-if="boosted"
                      >Start with an established vault and skip the starter objectives.</template
                    >
                    <template v-else>Follow the starter objectives to grow your vault.</template>
                  </dd>
                </div>
              </dl>
            </div>
            <Alert class="border-warning/40 bg-warning/10 text-warning">
              <AlertDescription class="text-warning"
                >Vaults are experimental. A future update may reset any vault, including regular
                starts.</AlertDescription
              >
            </Alert>
          </template>
        </CardContent>
        <CardFooter
          :class="{ sticky: step === 0 }"
          class="bottom-0 z-10 justify-between gap-3 border-t border-theme-primary/20 bg-surface py-4 [@media(max-height:760px)]:py-2"
        >
          <Button v-if="step > 0" type="button" variant="ghost" :disabled="creating" @click="step--"
            >Back</Button
          >
          <Button
            type="submit"
            :disabled="creating || (step === 0 && !number)"
            class="ml-auto shadow-glow-sm"
            :class="{ grow: step === steps.length - 1 }"
          >
            <Icon
              v-if="creating"
              icon="mdi:loading"
              class="animate-spin motion-reduce:animate-none"
            />
            {{ creating ? 'Creating...' : step === steps.length - 1 ? 'Create Vault' : 'Continue' }}
          </Button>
        </CardFooter>
      </form>
    </div>
  </Card>
</template>
