import { expect, test } from '@playwright/test'
import { setEnglishLocale } from './helpers/auth-fixtures'

const success = (data: unknown) => ({ code: 0, msg: 'success', data })

test.beforeEach(async ({ page }) => {
  await setEnglishLocale(page)
  await page.addInitScript(() => { document.cookie = 'XSRF-TOKEN=publication-fixture; path=/' })
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: success({
    userId: 'publisher', displayName: 'Publisher', platformRoles: ['SOFTWARE_ADMIN'], oauthProvider: 'local',
  }) }))
  await page.route('**/api/web/me/namespaces', route => route.fulfill({ json: success([
    { id: 7, slug: 'tools', displayName: 'Tools', status: 'ACTIVE' },
  ]) }))
  await page.route('**/api/web/notifications/unread-count', route => route.fulfill({ json: success({ count: 0 }) }))
})

test('switches all publishing tabs and submits imported MCP in one request on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  const serverJson = JSON.stringify({
    name: 'com.example/knowledge-server', title: 'Knowledge Server',
    remotes: [{ type: 'streamable-http', url: 'https://example.com/mcp' }],
  })
  const requests: { url: string; body: unknown }[] = []
  await page.route('**/api/v1/mcp-management/**', route => {
    requests.push({ url: route.request().url(), body: route.request().postDataJSON() })
    return route.fulfill({ json: success({ id: 19 }) })
  })
  await page.goto('/dashboard/publish')
  const tabs = page.getByRole('tablist')
  await expect(tabs.getByRole('tab')).toHaveCount(4, { timeout: 20000 })
  await tabs.getByRole('tab', { name: 'Skill', exact: true }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(tabs.getByRole('tab', { name: 'Plugin', exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByLabel('Upload an installer')).toBeVisible()
  await tabs.getByRole('tab', { name: 'MCP', exact: true }).click()
  await page.getByRole('button', { name: 'Import server.json' }).click()
  await page.getByLabel('server.json', { exact: true }).fill(serverJson)
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('Knowledge Server')
  await expect(page.getByRole('combobox', { name: 'Namespace', exact: true })).toHaveValue('7')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await page.getByRole('button', { name: 'Submit for review' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Submitted for review' })).toBeVisible()
  await expect(page.getByRole('region', { name: /Submitted for review/ })).toBeFocused()
  expect(requests).toHaveLength(1)
  expect(requests[0].url).toContain('/entries?submitForReview=true')
  expect(requests[0].body).toMatchObject({
    namespaceId: 7, slug: 'knowledge-server', displayName: 'Knowledge Server', visibility: 'PRIVATE', serverJson,
  })
})

test('uploads a versioned installer and publishes without typing package metadata', async ({ page }) => {
  const fileName = 'Desk Tools-v2.3.1-windows-x64.exe'
  const task = {
    id: 'installer-task', status: 'DRAFT', revision: 0, materialReady: false, fileName: '', byteSize: 0,
    draft: {} as Record<string, string>,
    progress: { phase: 'MATERIAL', warnings: [], results: [], detectedType: 'SOFTWARE' },
  }
  await page.route('**/api/v1/admin/software/apps?*', route => route.fulfill({ json: success({ items: [], total: 0 }) }))
  await page.route('**/api/web/publications**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/material-upload')) {
      Object.assign(task, { fileName, byteSize: 8, revision: 1 })
      return route.fulfill({ json: success({ ...task, progress: { ...task.progress,
        materialUpload: { chunkSizeBytes: 8, totalChunks: 1, receivedChunks: 0, totalBytes: 8 },
      } }) })
    }
    if (url.pathname.endsWith('/material-upload/1')) task.revision = 2
    if (url.pathname.endsWith('/material-upload/complete')) Object.assign(task, {
      revision: 3, materialReady: true, draft: { type: 'SOFTWARE', format: 'exe' },
    })
    if (url.pathname.endsWith('/installer-task') && route.request().method() === 'PUT') {
      Object.assign(task, { revision: 4, draft: route.request().postDataJSON().draft })
    }
    if (url.pathname.endsWith('/execute')) {
      expect(task.draft).toMatchObject({
        type: 'SOFTWARE', name: 'Desk Tools', slug: 'desk-tools', version: '2.3.1',
        format: 'exe', targetOs: 'windows', targetArch: 'x86_64',
      })
      Object.assign(task, { revision: 5, status: 'COMPLETE' })
    }
    return route.fulfill({ json: success(task) })
  })
  await page.goto('/dashboard/publish?tab=SOFTWARE')
  await page.getByLabel('Upload an installer').setInputFiles({
    name: fileName, mimeType: 'application/octet-stream', buffer: Buffer.from('MZmock!!'),
  })
  await expect(page.getByLabel('Version', { exact: true })).toHaveValue('2.3.1')
  await expect(page.getByRole('combobox', { name: 'Architecture', exact: true })).toHaveValue('x86_64')
  await page.getByRole('button', { name: 'Submit for publication' }).click()
  await expect(page.getByRole('status').filter({ hasText: /submission complete|submitted/i })).toBeVisible()
})
