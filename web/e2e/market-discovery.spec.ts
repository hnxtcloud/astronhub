import { expect, test } from '@playwright/test'

// Keep Vite's /src/api/ modules out of the API fixtures.
const apiRoutes = '**/api/{v1,web}/**'

const examples = [
  ['SOFTWARE', 'code-editor', 'Code Studio', '轻量代码编辑器，支持多语言开发、调试和扩展。', 'Windows'],
  ['SKILL', 'git-review', '代码审查助手', '审查提交记录，定位潜在问题并给出修改建议。', ''],
  ['PLUGIN', 'browser-tools', '浏览器工具箱', '检查页面结构，分析网络请求并捕获网页截图。', 'Codex'],
  ['MCP', 'database', '数据库连接器', '让开发工具访问授权的数据源，辅助查询和数据分析。', 'STDIO'],
  ['SKILL', 'pdf-reader', 'PDF 文档助手', '从 PDF 中提取表格、文字和摘要，简化文档处理。', ''],
  ['SOFTWARE', 'terminal', 'Terminal', '支持多标签页和自定义快捷键的终端工具。', 'Windows'],
  ['PLUGIN', 'figma-tools', '设计协作工具', '将设计图层和样式信息带入开发环境。', 'Claude Code'],
  ['MCP', 'agent-search', '知识库检索', '按关键字查找团队文档，返回相关段落和来源。', 'STREAMABLE_HTTP'],
].map(([type, slug, displayName, summary, target], id) => ({
  id: id + 1, type, slug, displayName, summary,
  namespace: type === 'SOFTWARE' ? '' : 'team-tools',
  coordinate: type === 'SOFTWARE' ? 'software:' + slug : type.toLowerCase() + ':@team-tools/' + slug,
  visibility: 'PUBLIC', status: 'ACTIVE', version: type === 'MCP' ? '3' : '1.2.' + id,
  targets: target ? [target] : [], primaryMetric: 1080 - id * 131,
}))

test.use({ locale: 'zh-CN' })
test('xthub discovery preserves the chosen view, search and return path', async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'zh'))
  await page.route(apiRoutes, async route => {
    const { pathname, searchParams } = new URL(route.request().url())
    if (pathname.endsWith('/auth/me')) return route.fulfill({ status: 401, json: { code: 401 } })
    if (pathname.endsWith('/software/apps/code-editor')) {
      return route.fulfill({ json: { code: 0, msg: 'ok', data: { slug: 'code-editor', name: 'Code Studio', releases: [] } } })
    }
    const q = searchParams.get('q') || ''
    const type = searchParams.get('type')
    const items = pathname.endsWith('/catalog/search') ? examples.filter(item =>
      (!type || type === 'ALL' || item.type === type) && (item.displayName + item.summary).includes(q),
    ) : []
    await route.fulfill({ json: { code: 0, msg: 'ok', data: { items, total: items.length, page: 0, size: 40 } } })
  })
  await page.goto('/')
  await expect(page).toHaveTitle('xthub')
  await expect(page.getByRole('article')).toHaveCount(8, { timeout: 20000 })
  for (const width of [1440, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width === 375) await expect(page.getByRole('searchbox')).toHaveAttribute('placeholder', '搜索应用')
    if ([1440, 375].includes(width)) await page.screenshot({ path: testInfo.outputPath('home-' + width + '.png') })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('switch').first().click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.screenshot({ path: testInfo.outputPath('dark.png') })
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.getByRole('button', { name: '代码审查' }).click()
  await expect(page.getByRole('searchbox')).toHaveValue('代码审查')
  await expect(page.getByRole('article')).toHaveCount(1)
  await page.getByRole('searchbox').fill('no-match')
  await expect(page.getByText('没有找到匹配的内容')).toBeVisible()
  await page.getByRole('button', { name: '清除筛选' }).click()
  await page.getByRole('button', { name: '软件', exact: true }).click()
  const summary = page.getByText(examples[0].summary, { exact: true })
  await expect(summary).toBeVisible()
  const descriptionBox = await summary.boundingBox()
  expect(descriptionBox?.width).toBeGreaterThan(500)
  await page.screenshot({ path: testInfo.outputPath('catalog.png') })
  await page.getByRole('button', { name: '卡片视图' }).click()
  await expect(page.getByRole('article')).toHaveCount(2)
  await page.getByRole('link', { name: 'Code Studio' }).click()
  await expect(page.getByRole('heading', { name: 'Code Studio' })).toBeVisible()
  const detailUrl = new URL(page.url())
  expect(detailUrl.searchParams.get('returnTo')).toContain('view=grid')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.getByRole('button', { name: '复制分享链接' }).click()
  await expect(page.getByText('分享链接已复制')).toBeVisible()
  const shared = await page.evaluate(() => navigator.clipboard.readText())
  expect(shared).toBe(detailUrl.origin + '/software/apps/code-editor')
  await expect(page).toHaveURL(detailUrl.href)
  await page.getByRole('link', { name: '返回上一页' }).click()
  await expect(page.getByRole('button', { name: '卡片视图' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('article')).toHaveCount(2)
  await page.goto(shared)
  await expect(page.getByRole('heading', { name: 'Code Studio' })).toBeVisible()
})

test('a blocked clipboard still offers the clean application link', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    localStorage.setItem('i18nextLng', 'zh')
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async () => { throw new DOMException('Denied', 'NotAllowedError') },
    } })
  })
  await page.route(apiRoutes, route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/me')) return route.fulfill({ status: 401, json: { code: 401 } })
    const data = path.endsWith('/software/apps/code-editor')
      ? { slug: 'code-editor', name: 'Code Studio', releases: [] } : []
    return route.fulfill({ json: { code: 0, msg: 'ok', data } })
  })
  await page.setViewportSize({ width: 320, height: 780 })
  await page.goto('/software/apps/code-editor?returnTo=%2Flogin%3FreturnTo%3D%252Fcatalog#software-use')
  const share = page.getByRole('button', { name: '复制分享链接' })
  await expect(share).toBeInViewport({ timeout: 20000 })
  await share.press('Enter')
  const field = page.getByRole('dialog').getByRole('textbox')
  await expect(field).toHaveValue(new URL(page.url()).origin + '/software/apps/code-editor')
  await expect(field).toBeFocused()
  await page.screenshot({ path: testInfo.outputPath('manual-copy.png') })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(field).toBeHidden()
})

test('console density follows the local preference without changing the marketplace', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'zh'))
  await page.route(apiRoutes, async route => {
    const path = new URL(route.request().url()).pathname
    const data = path.endsWith('/auth/me')
      ? { userId: 'fixture-user', displayName: 'Test User', platformRoles: [], canChangePassword: true }
      : path.endsWith('/unread-count') ? { count: 1 }
      : path.endsWith('/namespaces') ? [] : { items: [], total: 0, size: 40, page: 0 }
    await route.fulfill({ json: { code: 0, msg: 'ok', data } })
  })
  await page.goto('/dashboard')
  const button = page.getByRole('button', { name: '界面密度' })
  for (const [name, height] of [['紧凑', '24px'], ['标准', '32px'], ['宽松', '40px']]) {
    await button.click()
    await page.getByRole('menuitemradio', { name }).click()
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--xt-button-height').trim())).toBe(height)
  }
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable')
  await page.getByRole('link', { name: 'xthub', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: '应用市场' })).toBeVisible({ timeout: 20000 })
  await expect(page.locator('html')).not.toHaveAttribute('data-density', 'comfortable')
  await page.setViewportSize({ width: 320, height: 780 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

for (const locale of ['en', 'ru']) {
  test('mobile marketplace fits the viewport in ' + locale, async ({ page }) => {
    await page.addInitScript(lang => localStorage.setItem('i18nextLng', lang), locale)
    await page.route(apiRoutes, route => route.request().url().endsWith('/auth/me')
      ? route.fulfill({ status: 401, json: { code: 401 } })
      : route.fulfill({ json: { code: 0, msg: 'ok', data: { items: [], total: 0 } } }))
    await page.setViewportSize({ width: 320, height: 780 })
    await page.goto('/')
    await expect(page.getByRole('searchbox')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', new RegExp('^' + locale))
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}
