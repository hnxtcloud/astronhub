import { expect, test } from '@playwright/test'

test('import Markdown, review the replacement and display saved release notes', async ({ page, baseURL }) => {
  test.slow()
  const app = { id: 1, slug: 'demo', name: 'Demo', status: 'PUBLISHED', updatedAt: '2026-12-01T00:00:00Z' }
  const release = {
    id: 3, displayVersion: '1.4.3', releaseNotes: '原有说明', recommendations: [],
    packages: [{ id: 13, revisionNo: 1, targetOs: 'WINDOWS', targetArch: 'X86_64', status: 'PUBLISHED',
      originalFullVersion: '1.4.3', fileName: 'demo.exe', format: 'EXE', byteSize: 1024 }],
  }
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'zh'))
  await page.context().addCookies([{ name: 'XSRF-TOKEN', value: 'fixture', url: baseURL }])
  await page.route('**/api/{v1,web}/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    let data: unknown = []
    if (path.endsWith('/auth/me')) data = { userId: 'admin', displayName: 'Admin', platformRoles: ['SOFTWARE_ADMIN'] }
    if (path.endsWith('/admin/software/apps')) data = { items: [app], total: 1 }
    if (path.endsWith('/apps/1/releases')) data = [release]
    if (path.endsWith('/update-source')) data = { channels: [], anonymousEnabled: false }
    if (path.endsWith('/software/apps/demo')) data = { ...app, releases: [release] }
    if (path.endsWith('/software/releases/3') && req.method() === 'PUT') {
      release.releaseNotes = req.postDataJSON().releaseNotes
      data = release
    }
    await route.fulfill({ json: { code: 0, msg: 'ok', data } })
  })

  await page.goto('/admin/software?appId=1')
  await page.getByRole('button', { name: '编辑发布说明' }).click({ timeout: 90_000 })
  const dialog = page.getByRole('dialog')
  const markdown = '## 新功能\n\n- 支持 **离线安装**\n- 优化启动速度'
  const importFile = async () => {
    const chooser = page.waitForEvent('filechooser')
    await dialog.getByRole('button', { name: '导入 Markdown' }).click()
    await (await chooser).setFiles({ name: '更新.markdown', mimeType: 'text/markdown', buffer: Buffer.from(markdown) })
  }
  await importFile()
  await expect(dialog.getByRole('button', { name: '保存' })).toBeDisabled()
  await dialog.getByRole('button', { name: '保留原文' }).click()
  await expect(dialog.getByRole('textbox')).toHaveValue('原有说明')
  await importFile()
  await dialog.getByRole('button', { name: '替换', exact: true }).click()
  await expect(dialog.getByRole('textbox')).toHaveValue(markdown)
  await dialog.getByRole('button', { name: '预览' }).click()
  await expect(dialog.getByRole('heading', { name: '新功能' })).toBeVisible()
  await expect(dialog.getByRole('listitem')).toHaveCount(2)
  await page.setViewportSize({ width: 375, height: 770 })
  await expect(dialog.getByRole('button', { name: '编辑', exact: true })).toBeInViewport()
  expect(release.releaseNotes).toBe('原有说明')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('heading', { name: '新功能' })).toBeVisible()
  expect(release.releaseNotes).toBe(markdown)
  await page.goto('/software/apps/demo')
  await expect(page.getByRole('heading', { name: '新功能' })).toBeVisible()
  await expect(page.locator('li strong', { hasText: '离线安装' })).toBeVisible()
})
