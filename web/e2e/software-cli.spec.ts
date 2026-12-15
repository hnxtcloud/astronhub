import { expect, test } from '@playwright/test'

test('an administrator enables a portable CLI and users copy the selected package command', async ({ page }) => {
  const app = { id: 1, slug: 'rtk', name: 'RTK', status: 'PUBLISHED', guestAccessEnabled: true,
    cliCommand: null as string | null, updatedAt: '2026-12-01T00:00:00Z' }
  const pkg = { id: 78, targetOs: 'WINDOWS', targetArch: 'X86_64', format: 'ZIP',
    status: 'PUBLISHED', fileName: 'rtk-x86_64-pc-windows-msvc.zip', originalFullVersion: '1.3.0', byteSize: 6992194 }
  await page.addInitScript(() => {
    localStorage.setItem('i18nextLng', 'zh')
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => sessionStorage.setItem('copied', text),
    } })
  })
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    let data: unknown = []
    if (path.endsWith('/update-source')) data = { anonymousEnabled: false, channels: [] }
    if (path.endsWith('/auth/me')) data = { userId: 'admin', displayName: 'Admin', platformRoles: ['SOFTWARE_ADMIN'] }
    if (path.endsWith('/admin/software/apps')) data = { items: [app], total: 1, size: 20, page: 0 }
    if (path.endsWith('/admin/software/apps/1/cli-command')) {
      expect(route.request().method()).toBe('PUT')
      app.cliCommand = route.request().postDataJSON().cliCommand
      data = app
    }
    if (path.endsWith('/software/apps/rtk')) data = { ...app, releases: [
      { id: 2, displayVersion: '1.3.0', recommendations: [], packages: [
        pkg, { ...pkg, id: 79, targetOs: 'LINUX', fileName: 'rtk-linux.tar.gz', format: 'TAR_GZ' },
      ] },
    ] }
    await route.fulfill({ json: { code: 0, msg: 'ok', data } })
  })
  await page.goto('/admin/software?appId=1')
  const field = page.locator('#software-cli-command')
  await expect(field).toBeVisible({ timeout: 30000 })
  await field.fill('rtk')
  await page.getByRole('button', { name: '保存', exact: true }).first().click()
  await expect.poll(() => app.cliCommand).toBe('rtk')
  await page.goto('/software/apps/rtk')
  await expect(page.getByText(/xthub install tool:rtk --package-id 78/)).toBeVisible({ timeout: 15000 })
  await page.getByRole('radio', { name: /LINUX/ }).check()
  await page.getByRole('button', { name: '复制命令' }).click()
  const origin = new URL(page.url()).origin
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('copied')))
    .toBe(`xthub install tool:rtk --package-id 79 --registry ${origin}/`)
  await page.setViewportSize({ width: 375, height: 800 })
  await page.getByText(/xthub install tool:rtk --package-id 79/).scrollIntoViewIfNeeded()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
