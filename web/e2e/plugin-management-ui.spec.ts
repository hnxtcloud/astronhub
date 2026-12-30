import { expect, test } from '@playwright/test'

test('plugin management keeps review, import and publication scoped to the selected project', async ({ page }, testInfo) => {
  test.setTimeout(90000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'zh'))
  const hosts = ['claude-code', 'codex', 'pi']
  const distributions = hosts.map((runtimeKey, id) => ({
    id, runtimeKey, nativeName: 'baize', nativeVersion: '1.2.0', compatibilityEvidence: 'MANIFEST_VALIDATED',
    securityAssessment: 'NOT_SCANNED', manifestJson: '{}', inventoryJson: '{}', sha256: 'a'.repeat(64),
  }))
  const pending = { id: 11, version: '1.2.0', createdAt: '2026-12-25T08:00:00Z', status: 'PENDING_REVIEW',
    reviews: [], distributions, availableNativeChannels: ['GIT', 'NPM'], changelog: '支持三种宿主，统一任务流程。' }
  const reviewed = { ...pending, id: 12, version: '1.1.0', reviews: [
    { reviewerId: 'reviewer', decision: 'APPROVED', runtimeTestResult: 'PASSED', createdAt: '2026-12-24T08:00:00Z' },
  ], publication: { requiredChannels: 'HOSTED,NPM', completedChannels: 'HOSTED', status: 'FAILED' } }
  const project = { id: 1, namespace: 'tools', namespaceId: 7, slug: 'baize', displayName: 'Baize 研发流程', latestReleaseId: 10,
    status: 'ACTIVE', visibility: 'PUBLIC', canManage: true, canReview: true, canGovern: true,
    releases: [reviewed, pending, { ...pending, id: 10, status: 'PUBLISHED', version: '1.0.0' }] }
  const draft = { ...pending, id: 21, status: 'DRAFT', version: '2.0.0', changelog: '原说明' }
  const other = { ...project, id: 2, slug: 'code-review', displayName: '代码审查助手', latestReleaseId: undefined, releases: [draft] }
  const commands: string[] = []
  const preview = { id: 'preview', namespaceId: 7, expiresAt: '2026-12-29T08:00:00Z',
    candidates: hosts.map(runtime => ({ id: runtime, runtime, directory: 'package', nativeName: 'baize',
      version: '1.3.0', suggestedSlug: 'baize', status: 'NEW_VERSION' })) }
  const task = {
    id: 'upload', status: 'DRAFT', revision: 0, materialReady: false, fileName: 'baize.tgz', byteSize: 62363,
    draft: { type: 'PLUGIN', selections: [] },
    progress: { results: [], warnings: [], materialUpload: { chunkSizeBytes: 1024, totalChunks: 1 } },
  }
  let published: unknown
  let applied: unknown
  let checked = false
  await page.route(/^https?:\/\/[^/]+\/api\//, async route => {
    const { pathname, searchParams } = new URL(route.request().url())
    let data: unknown = []
    if (pathname.endsWith('/auth/me')) data = { userId: 'admin', displayName: '管理员', platformRoles: ['PLUGIN_ADMIN'] }
    else if (pathname.endsWith('/unread-count')) data = { count: 0 }
    else if (pathname.endsWith('/namespaces')) data = [{ id: 7, slug: 'tools', displayName: '研发工具', status: 'ACTIVE' }]
    else if (pathname.endsWith('/projects')) {
      const items = searchParams.get('pendingReview') === 'true' ? [project] : [project, other]
      data = { items, total: items.length, page: 0, size: 20 }
    } else if (pathname.endsWith('/projects/1')) data = project
    else if (pathname.endsWith('/projects/2')) data = other
    else if (pathname.endsWith('/releases/21') && route.request().method() === 'PATCH') {
      commands.push('save')
      if (commands.length === 1) return route.fulfill({ status: 400, json: { code: 400, msg: '说明未能保存' } })
      draft.changelog = route.request().postDataJSON().changelog
      data = draft
    } else if (pathname.endsWith('/releases/21/submit')) {
      commands.push('submit')
      data = draft
    }
    else if (pathname.endsWith('/files')) data = { files: [] }
    else if (pathname.endsWith('/settings')) data = {}
    else if (pathname.endsWith('/publication-recovery')) data = [
      { channel: 'HOSTED', state: 'SUCCEEDED', planRevision: 1 },
      { channel: 'NPM', state: checked ? 'SUCCEEDED' : 'UNKNOWN', planRevision: 1 },
    ]
    else if (pathname.endsWith('/publish-channels')) checked = true
    else if (pathname.startsWith('/api/web/publications')) {
      if (route.request().method() !== 'GET') task.revision++
      if (pathname.endsWith('/complete')) task.materialReady = true
      if (pathname.endsWith('/upload') && route.request().method() === 'PUT') task.draft = route.request().postDataJSON().draft
      if (pathname.endsWith('/preview')) Object.assign(task.progress, { preview })
      if (pathname.endsWith('/execute')) {
        published = task.draft.selections
        task.status = 'COMPLETE'
      }
      data = task
    } else if (pathname.endsWith('/imports')) data = preview
    else if (pathname.endsWith('/apply')) {
      applied = route.request().postDataJSON()
      data = { results: hosts.map(candidateId => ({ candidateId, status: 'IMPORTED' })) }
    }
    await route.fulfill({ json: { code: 0, msg: 'ok', data } })
  })
  await page.goto('/dashboard/plugins')
  const publish = page.getByRole('link', { name: '发布新版本' })
  await expect(publish).toHaveAttribute('href', /projectId=1&namespace=tools/, { timeout: 20000 })
  await expect(page.getByText('Claude Code · Codex · Pi').first()).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.screenshot({ path: testInfo.outputPath('projects.png') })
  const versions = page.getByRole('searchbox', { name: '搜索版本号、宿主或版本说明' })
  await versions.fill('1.1.0')
  await expect(page.getByText('v1.2.0')).toBeHidden()
  await versions.clear()
  await page.getByText('v1.1.0').click()
  await expect(page.getByRole('button', { name: '重试失败渠道' })).toHaveCount(0)
  await page.getByRole('button', { name: '核对发布结果' }).click()
  await expect.poll(() => checked).toBe(true)
  await page.getByRole('searchbox', { name: '搜索名称、标识或命名空间' }).fill('CODE-review')
  await expect(publish).toHaveAttribute('href', /projectId=2/)
  await page.getByRole('button', { name: '清除筛选' }).click()
  await page.getByRole('button', { name: /代码审查助手/ }).click()
  await expect(publish).toHaveAttribute('href', /projectId=2/)
  await page.getByText('v2.0.0').click()
  const notes = page.locator('article textarea').first()
  await notes.fill('更新后的说明')
  const submit = page.getByRole('button', { name: '提交审核', exact: true })
  await submit.click()
  await expect(page.locator('article [role=alert]').first()).toBeVisible()
  expect(commands).toEqual(['save'])
  await expect(notes).toHaveValue('更新后的说明')
  await expect(notes).toBeEditable()
  await submit.click()
  await expect.poll(() => commands).toEqual(['save', 'save', 'submit'])
  expect(draft.changelog).toBe('更新后的说明')
  await page.getByLabel('仅待审核').check()
  await expect(page.getByLabel('审核意见')).toBeVisible()
  await expect(page.getByText('v1.1.0')).toHaveCount(0)
  await expect(page.getByRole('link', { name: '下载 Pi TGZ' })).toHaveAttribute('href', /runtime=pi/)
  for (const width of [1440, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width === 1440 || width === 375) await page.screenshot({ path: testInfo.outputPath('review-' + width + '.png') })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('switch').first().click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.screenshot({ path: testInfo.outputPath('dark.png') })
  await page.setViewportSize({ width: 320, height: 900 })
  await page.getByRole('button', { name: '离线插件导入' }).click()
  await page.getByLabel('离线归档').setInputFiles({ name: 'baize.tgz', mimeType: 'application/gzip', buffer: Buffer.from('fixture') })
  await page.getByRole('button', { name: '预览归档' }).click()
  const target = page.getByLabel('目标项目')
  await expect(target).toHaveValue('1')
  await expect(target.locator('option')).toHaveCount(3)
  for (const host of ['Claude Code', 'Codex', 'Pi']) await page.getByLabel('选择 baize · ' + host).check()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('import.png') })
  await page.getByRole('button', { name: '导入选中草稿' }).click()
  await expect.poll(() => applied).toMatchObject({ selections: hosts.map(candidateId => ({ candidateId, projectId: 1 })) })
  await publish.click()
  await expect(page).toHaveURL(/dashboard\/publish\?tab=PLUGIN&projectId=1&namespace=tools/)
  await expect(page.getByRole('tab', { name: '插件' })).toHaveAttribute('aria-selected', 'true')
  await page.setViewportSize({ width: 1024, height: 900 })
  await page.locator('#publication-file').setInputFiles({ name: 'baize.tgz', mimeType: 'application/gzip', buffer: Buffer.from('fixture') })
  await page.getByRole('button', { name: '核对包内内容' }).click()
  await expect(page.getByLabel('目标项目')).toHaveValue('1')
  for (const host of ['Claude Code', 'Codex', 'Pi']) await page.getByLabel('选择 baize · ' + host).check()
  await page.screenshot({ path: testInfo.outputPath('publish.png') })
  await page.getByRole('button', { name: '提交发布', exact: true }).click()
  await expect.poll(() => published).toEqual(hosts.map(candidateId => ({ candidateId, projectId: 1, visibility: 'PUBLIC', slug: 'baize' })))
  expect(errors).toEqual([])
})
