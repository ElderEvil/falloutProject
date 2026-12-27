import type { components } from '@/core/types/api.generated'
import { apiPost } from '@/core/utils/api'

export async function submitBugReport(
  report: components['schemas']['BugReportCreate'],
  screenshot?: Blob,
  signal?: AbortSignal
) {
  const endpoint = '/api/v1/bug-reports'
  const timeout = AbortSignal.timeout(30000)
  const options = {
    skipErrorNotification: true,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }
  if (!screenshot) return apiPost(endpoint, report, options)
  const form = new FormData()
  form.append('description', report.description)
  form.append('context', JSON.stringify(report.context))
  form.append('screenshot', screenshot, 'screenshot.jpg')
  return apiPost(endpoint + '/with-screenshot', form, {
    ...options,
    headers: { 'Content-Type': 'multipart/form-data' },
  })
}

export async function prepareScreenshot(file: File) {
  if (
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    file.size > 20 * 1024 * 1024
  )
    throw new Error('Choose a PNG, JPEG or WebP up to 20 MB.')
  const source = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 1600 / Math.max(source.width, source.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(source.width * scale))
    canvas.height = Math.max(1, Math.round(source.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image processing unavailable.')
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
    const image = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85)
    )
    if (!image || image.size > 3 * 1024 * 1024) throw new Error('Try a smaller screenshot.')
    return image
  } finally {
    source.close()
  }
}
