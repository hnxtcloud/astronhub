import { expect, test } from '@playwright/test'
import { setEnglishLocale } from './helpers/auth-fixtures'

test('keeps software filters in the server query and the return link', async ({ page }) => {
  await setEnglishLocale(page)
  const app = { id: 1, name: 'Editor', slug: 'editor', categoryCode: 'tools', categoryName: 'Tools' }
  await page.route('**/api/v1/auth/me', route => route.fulfill({
    json: { code: 0, msg: 'ok', data: { userId: 'reader', displayName: 'Reader', platformRoles: [] } },
  }))
  await page.route('**/api/web/notifications/unread-count', route => route.fulfill({
    json: { code: 0, msg: 'ok', data: { count: 0 } },
  }))
  const queries: URLSearchParams[] = []
  await page.route('**/api/v1/software/**', route => {
    const url = new URL(route.request().url())
    const respond = (data: unknown) => route.fulfill({ json: { code: 0, msg: 'ok', data } })
    if (url.pathname.endsWith('/categories')) return respond([{ code: 'tools', name: 'Tools' }])
    if (url.pathname.endsWith('/editor')) return respond({ ...app, releases: [] })
    queries.push(url.searchParams)
    return respond({ items: [app], total: 50 })
  })

  await page.goto('/software?q=edit&category=tools&page=1')
  const os = page.locator('main select').first()
  const arch = page.locator('main select').nth(1)
  await os.selectOption('MACOS')
  await expect(os).toHaveValue('MACOS')
  await arch.selectOption('ARM64')
  await expect.poll(() => Object.fromEntries(queries.at(-1) ?? [])).toEqual({
    keyword: 'edit', page: '0', size: '20', category: 'tools', os: 'MACOS', arch: 'ARM64',
  })
  await page.getByRole('link', { name: /Editor/ }).click()
  await expect(page).toHaveURL(/\/software\/apps\/editor\?returnTo=/)
  await page.locator('main nav a').first().click()
  await expect(os).toHaveValue('MACOS')
  await expect(arch).toHaveValue('ARM64')
  await expect(page.locator('main input').first()).toHaveValue('edit')
  expect(new URL(page.url()).searchParams.get('category')).toBe('tools')
})
