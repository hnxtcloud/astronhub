import { expect, test } from '@playwright/test'

test('MCP management searches all pages, reuses a published profile and saves before submit', async ({ page }, testInfo) => {
  test.setTimeout(90000)
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'zh'))
  const profile = { profileKey: 'default', displayName: '数据库', transportType: 'STDIO',
    commandTemplate: 'npx', arguments: ['-y', 'example-server'], variables: [] }
  const live = { id: 11, revisionNumber: 1, status: 'PUBLISHED', sourceKind: 'MANUAL', profiles: [profile], reviews: [] }
  const entry = { id: 1, displayName: '数据库助手', namespace: 'tools', slug: 'database', latestRevisionId: 11,
    status: 'ACTIVE', visibility: 'PRIVATE', canManage: true, canReview: true, revisions: [live] }
  const archive = { ...entry, id: 101, slug: 'legacy', displayName: '旧版服务', status: 'ARCHIVED', canManage: false }
  const items = Array.from({ length: 100 }, (_, i) => i === 0 ? entry : { ...entry, id: i + 1, slug: 'server-' + i, displayName: '服务 ' + i })
  items.push(archive)
  const writes: string[] = []
  await page.route(/^https?:\/\/[^/]+\/api\//, async route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    let data: unknown = []
    if (pathname.endsWith('/auth/me')) data = { userId: 'admin', displayName: '管理员', platformRoles: ['MCP_ADMIN'] }
    else if (pathname.endsWith('/unread-count')) data = { count: 0 }
    else if (pathname.endsWith('/entries')) {
      const size = Number(searchParams.get('size'))
      const start = Number(searchParams.get('page')) * size
      const results = searchParams.get('pendingReview') === 'true' ? [] : items
      data = { items: results.slice(start, start + size), total: results.length, size }
    } else if (pathname.includes('/entries/') && request.method() === 'GET') data = items[Number(pathname.split('/').at(-1)) - 1]
    else if (pathname.endsWith('/entries/1/revisions')) {
      expect(request.postDataJSON().profiles[0]).toMatchObject(profile)
      entry.revisions.unshift({ ...live, id: 12, revisionNumber: 2, status: 'DRAFT' })
      writes.push('create')
    } else if (pathname.endsWith('/revisions/12')) {
      expect(request.method()).toBe('PUT')
      expect(request.postDataJSON().profiles[0].commandTemplate).toBe('node')
      writes.push('save')
    } else if (pathname.endsWith('/revisions/12/submit')) {
      entry.revisions[0].status = 'PENDING_REVIEW'
      writes.push('submit')
    }
    await route.fulfill({ json: { code: 0, msg: 'ok', data } })
  })
  await page.goto('/dashboard/mcp-servers')
  await expect(page.getByRole('heading', { name: entry.displayName })).toBeVisible({ timeout: 20000 })
  await page.getByRole('button', { name: '下一页' }).click()
  await expect(page.getByRole('button', { name: /@tools\/server-20/ })).toBeVisible()
  await page.getByRole('button', { name: '上一页' }).click()
  const search = page.getByRole('searchbox', { name: '搜索名称、标识或命名空间' })
  await search.fill('@tools/LEGACY')
  await expect(page.getByRole('heading', { name: archive.displayName })).toBeVisible()
  await page.getByLabel('目录状态').selectOption('published')
  await expect(page.getByText(/没有匹配的结果/)).toBeVisible()
  await expect(page.getByRole('heading', { name: archive.displayName })).toHaveCount(0)
  await page.getByRole('button', { name: '清除筛选' }).click()
  await page.getByLabel('仅看待审核').check()
  await expect(page.getByText('暂无待审核内容。')).toBeVisible()
  await page.getByLabel('仅看待审核').uncheck()
  await page.getByText('新建草稿修订').click()
  await page.getByRole('button', { name: '复用 r1 的连接模板' }).click()
  await page.getByRole('button', { name: '创建草稿' }).click()
  await page.getByRole('button', { name: '删除草稿' }).click()
  await page.getByRole('button', { name: '取消' }).click()
  const draft = page.locator('article').filter({ hasText: '修订 r2' })
  await draft.getByLabel('命令', { exact: true }).fill('node')
  await draft.getByRole('button', { name: '添加变量' }).click()
  await draft.getByPlaceholder('名称', { exact: true }).fill('DB_URL')
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  for (const width of [1440, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width === 1440 || width === 375) await page.screenshot({ path: testInfo.outputPath('draft-' + width + '.png'), fullPage: true })
  }
  await draft.getByRole('button', { name: '提交审核' }).click()
  await expect.poll(() => writes).toEqual(['create', 'save', 'submit'])
})
