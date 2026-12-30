<script setup lang="ts">
import { computed, ref } from 'vue'
import { Input } from '@/core/components/ui/input'
import { Button } from '@/core/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogHeader,
} from '@/core/components/ui/dialog'

const props = defineProps<{
  name: string
  count: number
  price?: number | null
  disabled: boolean
}>()
const emit = defineEmits<{ cancel: []; confirm: [quantity: number] }>()
const quantity = ref('1')
const amount = computed(() => Number(quantity.value))
const valid = computed(
  () => Number.isInteger(amount.value) && amount.value >= 1 && amount.value <= props.count
)
</script>

<template>
  <Dialog open @update:open="!$event && emit('cancel')">
    <DialogContent class="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto font-mono sm:max-w-sm">
      <DialogHeader>
        <DialogTitle class="pr-6 leading-snug break-words">Sell {{ name }}</DialogTitle>
        <DialogDescription>{{ count }} in storage · {{ price }} caps each</DialogDescription>
      </DialogHeader>
      <form
        class="space-y-4"
        @submit.prevent="valid && price != null && !disabled && emit('confirm', amount)"
      >
        <label for="sale-count" class="block text-sm">Quantity to sell</label>
        <div class="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            aria-label="Decrease quantity"
            :disabled="amount <= 1"
            @click="quantity = String(amount - 1)"
            >−</Button
          >
          <Input
            id="sale-count"
            :model-value="quantity"
            @update:model-value="quantity = String($event)"
            type="number"
            inputmode="numeric"
            min="1"
            :max="count"
            step="1"
            required
            class="h-10 min-w-0 flex-1 rounded-md border border-theme-primary bg-transparent text-center text-lg font-bold focus-visible:ring-2 focus-visible:ring-theme-primary"
          />
          <Button
            type="button"
            variant="outline"
            aria-label="Increase quantity"
            :disabled="amount >= count"
            @click="quantity = String(amount + 1)"
            >+</Button
          >
          <Button
            type="button"
            variant="outline"
            aria-label="Select all"
            @click="quantity = String(count)"
            >All</Button
          >
        </div>
        <div aria-live="polite" class="rounded-md bg-surface-raised p-3 text-sm">
          <template v-if="valid">
            <p>{{ count - amount }} left in storage</p>
            <p class="mt-1 font-bold text-(--color-caps)">
              Sale value · {{ amount * (price ?? 0) }} caps
            </p>
          </template>
          <p v-else>Enter a whole number from 1 to {{ count }}.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" type="button" @click="emit('cancel')">Cancel</Button>
          <Button
            type="submit"
            :disabled="disabled || !valid || price == null"
            class="bg-(--color-caps) text-black"
            >Sell {{ valid ? amount : '' }}</Button
          >
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
