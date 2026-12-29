import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { mockApi } from './support/api'
import { PLAYER, standardApi } from './support/data'
import { openAs, open } from './support/session'

const endpoint = '/api/v1/bug-reports'

test('anonymous reports keep the draft on failure and omit private data', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  const reports: unknown[] = []
  await mockApi(page, [
    {
      path: endpoint,
      reply: (route) => {
        reports.push(route.request().postDataJSON())
        return reports.length === 1
          ? { status: 503, json: { detail: 'Try again' } }
          : { status: 202, json: { msg: 'Report received' } }
      },
    },
    ...standardApi(),
  ])
  await open(page, '/login?token=private')
  await page.getByText('Report a bug', { exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Sign in to attach a screenshot.')).toBeVisible()
  const send = dialog.getByRole('button', { name: 'Send report' })
  await expect(send).toBeDisabled()
  await dialog.getByRole('textbox').fill('  Login stalls  ')
  await send.click()
  await expect(dialog.getByRole('alert')).toContainText('Could not send')
  await expect(dialog.getByRole('textbox')).toHaveValue('  Login stalls  ')
  await send.click()
  await expect(dialog).toBeHidden()
  expect(reports[1]).toMatchObject({ description: 'Login stalls', context: { route: '/login' } })
  expect(JSON.stringify(reports)).not.toContain('private')
})

async function openPlayerReport(page: Page) {
  await mockApi(page, [
    { path: endpoint, reply: () => ({ status: 503, json: { detail: 'Try again' } }) },
    {
      path: endpoint + '/with-screenshot',
      reply: () => ({ status: 202, json: { msg: 'Report received' } }),
    },
    {
      path: '/api/v1/auth/oauth/accounts',
      reply: () => ({ json: { providers: [], has_password: true } }),
    },
    ...standardApi({ user: PLAYER }),
  ])
  await openAs(page, '/profile', { user: PLAYER, dismissWhatsNew: true })
  await page.getByRole('button', { name: /User menu for/ }).click()
  await page.getByRole('menuitem', { name: 'Report a bug' }).click()
  return page.getByRole('dialog')
}

for (const [screen, width] of [
  ['Desktop', 1280],
  ['Mobile', 390],
] as const) {
  test(`report dialog keyboard flow — ${screen}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 })
    const dialog = await openPlayerReport(page)
    const field = dialog.getByRole('textbox')
    const send = dialog.getByRole('button', { name: 'Send report' })
    const draft =
      process.env[`PENCIL_${screen.toUpperCase()}`] ?? 'The names disappeared from the crew list.'
    await field.fill(draft)
    await expect(field).toBeFocused()
    if (screen === 'Mobile') {
      for (let i = 0; i < 6 && !(await send.evaluate((el) => el === document.activeElement)); i++) {
        await page.keyboard.press('Tab')
      }
      await expect(send).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(dialog.getByRole('alert')).toContainText('Could not send')
      await expect(field).toHaveValue(draft)
      await expect(send).toBeEnabled()
    }
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 })
    await expect(send).toBeInViewport({ ratio: 1 })
    await expect(dialog).toBeInViewport({ ratio: 1 })
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    if (process.env.PENCIL_OUTPUT) {
      await page.screenshot({
        path: join(process.env.PENCIL_OUTPUT, screen + '-vue.png'),
        animations: 'disabled',
        scale: 'css',
      })
      writeFileSync(
        join(process.env.PENCIL_OUTPUT, screen + '-dialog.json'),
        JSON.stringify(await dialog.boundingBox())
      )
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })
}

test('players can upload, remove and paste a resized screenshot', async ({ page }) => {
  const dialog = await openPlayerReport(page)
  await dialog.getByRole('textbox').fill('Broken settings')
  const chooser = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: 'Attach screenshot' }).click()
  await (
    await chooser
  ).setFiles({ name: 'secret.png', mimeType: 'image/png', buffer: await page.screenshot() })
  const preview = dialog.getByRole('img', { name: 'Attached screenshot' })
  await expect(preview).toBeVisible()
  const thumbnail = await preview.boundingBox()
  await dialog.getByText('Remove screenshot').click()
  await expect(preview).toHaveCount(0)
  await dialog.getByRole('textbox').evaluate(async (el) => {
    const canvas = document.createElement('canvas')
    canvas.width = 3200
    canvas.height = 800
    const data = new DataTransfer()
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!)))
    data.items.add(new File([blob], 'private.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
  })
  await expect
    .poll(() => preview.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBe(1600)
  expect(await preview.boundingBox()).toMatchObject({
    width: thumbnail!.width,
    height: thumbnail!.height,
  })
  const request = page.waitForRequest('**/bug-reports/with-screenshot')
  await dialog.getByRole('button', { name: 'Send report' }).click()
  const body = (await request).postDataBuffer()!.toString('latin1')
  expect(body).toContain('Broken settings')
  expect(body).toContain('image/jpeg')
  expect(body).toContain('screenshot.jpg')
  expect(body).toContain('/profile')
  await expect(dialog).toBeHidden()
})

test('uncaught errors and rejected promises send only safe diagnostics', async ({ page }) => {
  const reports: unknown[] = []
  await mockApi(page, [
    {
      path: endpoint,
      reply: (route) => {
        reports.push(route.request().postDataJSON())
        return { status: 202, json: { msg: 'Report received' } }
      },
    },
    ...standardApi(),
  ])
  await open(page, '/login?token=private')
  await page.getByText('Report a bug', { exact: true }).click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.evaluate(() => {
    console.error('private', new Error('private'))
    window.dispatchEvent(new ErrorEvent('error', { error: new TypeError('private'), lineno: 15 }))
    window.dispatchEvent(
      new PromiseRejectionEvent('unhandledrejection', {
        promise: Promise.resolve(),
        reason: 'private',
      })
    )
  })
  await expect.poll(() => reports.length).toBe(2)
  expect(JSON.stringify(reports)).not.toContain('private')
  expect(reports).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ description: expect.stringContaining('TypeError') }),
      expect.objectContaining({ description: expect.stringContaining('Unhandled rejection') }),
    ])
  )
})
