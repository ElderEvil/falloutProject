import { ref } from 'vue'

export interface ToastAction {
  label: string
  run: () => void
}

export interface Toast {
  id: string
  message: string
  variant: 'success' | 'error' | 'warning' | 'info'
  duration?: number
  count?: number
  /** Optional inline action (e.g. Undo after a destructive write); closes the toast when run. */
  action?: ToastAction
}

const toasts = ref<Toast[]>([])
let toastId = 0
const MAX_TOASTS = 5
const timeoutHandles = new Map<string, ReturnType<typeof setTimeout>>()

const DEFAULT_DURATIONS: Record<Toast['variant'], number> = {
  success: 3000,
  info: 5000,
  warning: 7000,
  error: 7000,
}

function getGroupKey(variant: Toast['variant'], message: string): string {
  return `${variant}:${message}`
}

function clearTimeout(id: string): void {
  const handle = timeoutHandles.get(id)
  if (handle !== undefined) {
    globalThis.clearTimeout(handle)
    timeoutHandles.delete(id)
  }
}

export function useToast() {
  const show = (
    message: string,
    variant: Toast['variant'] = 'info',
    duration?: number,
    action?: ToastAction
  ) => {
    const finalDuration = duration !== undefined ? duration : DEFAULT_DURATIONS[variant]

    const groupKey = getGroupKey(variant, message)

    // Grouping rewrites the toast in place, so an actionable toast can never share a slot:
    // a second action would overwrite the first action's Undo target. Only actionless toasts merge.
    const existingIndex = action
      ? -1
      : toasts.value.findIndex((t) => !t.action && getGroupKey(t.variant, t.message) === groupKey)

    if (existingIndex !== -1) {
      const existingToast = toasts.value[existingIndex]
      existingToast.count = (existingToast.count ?? 1) + 1

      clearTimeout(existingToast.id)

      if (finalDuration > 0) {
        const handle = setTimeout(() => {
          remove(existingToast.id)
        }, finalDuration)
        timeoutHandles.set(existingToast.id, handle)
      }

      return existingToast.id
    }

    if (variant === 'error') {
      // Evicting a sibling error would drop its Undo, so actionable errors keep their slot.
      toasts.value
        .filter((toast) => toast.variant === 'error' && !toast.action)
        .forEach((toast) => remove(toast.id))
    }

    const id = `toast-${toastId++}`
    const toast: Toast = { id, message, variant, duration: finalDuration, count: 1 }
    if (action) toast.action = action

    if (toasts.value.length >= MAX_TOASTS) {
      const oldestToast = toasts.value.shift()
      if (oldestToast) {
        clearTimeout(oldestToast.id)
      }
    }

    toasts.value.push(toast)

    if (finalDuration > 0) {
      const handle = setTimeout(() => {
        remove(id)
      }, finalDuration)
      timeoutHandles.set(id, handle)
    }

    return id
  }

  const remove = (id: string) => {
    const index = toasts.value.findIndex((t) => t.id === id)
    if (index !== -1) {
      clearTimeout(id)
      toasts.value.splice(index, 1)
    }
  }

  const success = (message: string, duration?: number, action?: ToastAction) =>
    show(message, 'success', duration, action)
  const error = (message: string, duration?: number, action?: ToastAction) =>
    show(message, 'error', duration, action)
  const warning = (message: string, duration?: number, action?: ToastAction) =>
    show(message, 'warning', duration, action)
  const info = (message: string, duration?: number, action?: ToastAction) =>
    show(message, 'info', duration, action)

  return {
    toasts,
    show,
    remove,
    success,
    error,
    warning,
    info,
  }
}
