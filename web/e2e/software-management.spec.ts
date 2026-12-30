import { expect, test } from '@playwright/test'

test('manage a single app, rename it and remove only a mistaken upload', async ({ page, baseURL }) => {
  test.slow()
  const common = { description: '原说明', categoryCode: 'dev', updatedAt: '2026-12-01T00:00:00Z' }
  const apps = [
    { ...common, id: 1, slug: 'baize', name: 'Baize Setup x64', status: 'PUBLISHED' },
    { ...common, id: 2, slug: 'baize-harness', name: 'Baize Harness', status: 'TAKEN_DOWN' },
  ]
  const writes: string[] = []
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'zh'))
  await page.context().addCookies([{ name: 'XSRF-TOKEN', value: 'fixture', url: baseURL }])
  await page.route('**/api/{v1,web}/**', async route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    let data: unknown = []
    if (pathname.endsWith('/auth/me')) data = { userId: 'admin', displayName: 'Admin', platformRoles: ['SUPER_ADMIN'] }
    if (pathname.endsWith('/admin/software/apps')) {
      const id = searchParams.get('appId')
      expect(searchParams.has('keyword')).toBe(false)
      const items = id ? apps.filter(app => app.id === Number(id)) : apps
      data = { items, total: items.length }
    }
    if (pathname.endsWith('/software/apps/baize')) data = { ...apps[0], releases: [] }
    if (pathname.endsWith('/update-source')) data = { channels: [], anonymousEnabled: false }
    if (req.method() === 'PUT' && pathname.endsWith('/apps/1')) {
      expect(req.postDataJSON()).toEqual({ name: 'Baize', description: '原说明', categoryCode: 'dev' })
      apps[0].name = req.postDataJSON().name
      data = apps[0]
      writes.push('rename')
    }
    if (req.method() === 'DELETE') {
      expect(pathname).toBe('/api/v1/admin/software/apps/2')
      expect(searchParams.get('confirmSlug')).toBe('baize-harness')
      apps.splice(1, 1)
      data = null
      writes.push('delete')
    }
    await route.fulfill({ json: { code: 0, msg: 'ok', data } })
  })

  await page.goto('/software/apps/baize')
  await page.getByRole('button', { name: '编辑名称和说明' }).click({ timeout: 90_000 })
  await expect(page.getByRole('dialog').getByLabel('名称', { exact: true })).toHaveValue('Baize Setup x64')
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
  await page.goto('/admin/software?appId=1&slug=baize')
  const profile = page.getByRole('region', { name: 'baize', exact: true })
  await expect(profile).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('Baize Harness')).toHaveCount(0)
  await profile.getByRole('button', { name: '编辑名称和说明' }).click()
  const dialog = page.getByRole('dialog')
  const name = dialog.getByLabel('名称', { exact: true })
  await expect(name).toHaveValue('Baize Setup x64')
  await name.fill('  ')
  await expect(dialog.getByRole('button', { name: '保存' })).toBeDisabled()
  await name.fill(' Baize ')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(profile.getByText('Baize', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '返回软件列表' }).click()
  await expect(page.getByRole('columnheader', { name: '状态' })).toBeVisible()
  const wrong = page.getByRole('row').filter({ hasText: '@baize-harness' })
  await wrong.getByRole('button', { name: '版本', exact: true }).click()
  await expect(page.getByRole('region', { name: 'baize-harness' })).toBeVisible()
  await page.getByRole('button', { name: '删除软件' }).click()
  const confirm = dialog.getByRole('button', { name: '确认删除' })
  await dialog.getByRole('textbox').fill('baize')
  await expect(confirm).toBeDisabled()
  await dialog.getByRole('button', { name: '取消' }).click()
  expect(writes).toEqual(['rename'])
  await page.setViewportSize({ width: 375, height: 800 })
  await page.getByRole('button', { name: '删除软件' }).click()
  await dialog.getByRole('textbox').fill('baize-harness')
  await expect(confirm).toBeInViewport()
  await confirm.click()
  await expect(page.getByRole('row').filter({ hasText: '@baize' })).toHaveCount(1)
  await expect(wrong).toHaveCount(0)
  expect(writes).toEqual(['rename', 'delete'])
  await expect(page.getByRole('row').filter({ hasText: '@baize' }).getByRole('button', { name: '编辑名称和说明' })).toBeInViewport()
  await expect(page.getByText(/已删除.*后台清理/).first()).toBeHidden({ timeout: 10000 })
})
