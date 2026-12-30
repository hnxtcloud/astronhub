import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'

test('recover a misplaced draft and reuse a published EXE with its update files', async ({ page, baseURL }, testInfo) => {
  test.slow()
  const bytes = Buffer.from('synthetic-installer')
  const digest = (algorithm: string) => createHash(algorithm).update(bytes)
  const pkg = { id: 13, revisionNo: 1, targetOs: 'WINDOWS', targetArch: 'X86_64', status: 'PUBLISHED',
    confirmedBy: 'admin', originalFullVersion: '1.4.3', fileName: 'app setup.exe', format: 'EXE',
    byteSize: bytes.length, sha256: digest('sha256').digest('hex') }
  const releases = [
    { id: 1, displayVersion: '__pending_metadata__empty', packages: [] },
    { id: 2, displayVersion: '__pending_metadata__legacy', packages: [] },
    { id: 3, displayVersion: '1.4.3', packages: [pkg] },
  ]
  const target = { targetOs: 'WINDOWS', targetArch: 'X86_64', machineVersion: '1.4.3', tag: 'v1.4.3',
    channel: 'stable', variant: 'default', protocol: 'ELECTRON' }
  const assets: { id: number; role: string; relativePath: string; byteSize: number; packageRevisionId?: number }[] = []
  let draft = { ...target, id: 10, catalogReleaseId: 2, status: 'DRAFT', assets }
  const channels: { id: number; slug: string; virtualProjectPath: string }[] = []
  const writes: string[] = []
  await page.addInitScript(() => { localStorage.setItem('i18nextLng', 'zh') })
  await page.context().addCookies([{ name: 'XSRF-TOKEN', value: 'fixture', url: baseURL }])
  await page.route('**/api/web/notifications/unread-count', route => route.fulfill({ json: { code: 0, msg: 'ok', data: { count: 0 } } }))
  await page.route('**/api/v1/**', async route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    const path = pathname.replace('/api/v1/admin/software', '')
    let data: unknown = []
    if (pathname.endsWith('/auth/me')) data = { userId: 'admin', displayName: 'Admin', platformRoles: ['SOFTWARE_ADMIN'] }
    if (path === '/apps') data = { items: [{ id: 1, slug: 'demo', name: 'Demo', status: 'PUBLISHED', updatedAt: '2026-12-01T00:00:00Z' }], total: 1 }
    if (path === '/apps/1/releases') data = releases
    if (path.endsWith('/update-source')) data = { channels, anonymousEnabled: false }
    if (path.endsWith('/update-channels')) {
      channels.push({ id: 1, ...req.postDataJSON() })
      data = channels[0]
    }
    if (path === '/update-releases' && req.method() === 'GET') {
      data = draft.id && draft.catalogReleaseId === Number(searchParams.get('catalogReleaseId')) ? [draft] : []
    }
    if (path === '/update-releases' && searchParams.has('applicationId')) data = [{ ...target, id: 8, assets: [] }]
    if (req.method() !== 'GET' && (path.startsWith('/update-releases') || path.startsWith('/uploads'))) {
      writes.push(req.method() + ' ' + path)
      if (path === '/update-releases/10') draft.id = 0
      if (path === '/update-releases') {
        expect(req.postDataJSON()).toMatchObject({ ...target, catalogReleaseId: 3 })
        draft = { ...draft, id: 11, catalogReleaseId: 3 }
        data = draft
      }
      if (path.endsWith('/package-assets')) {
        expect(req.postDataJSON()).toEqual({ packageRevisionId: 13, relativePath: 'dist/app setup.exe', confirmedInstallerFamily: 'NSIS' })
        assets.push({ ...req.postDataJSON(), id: 1, role: 'INSTALLER', byteSize: bytes.length,
          installerFamilyConfirmedBy: 'admin', installerFamilyConfirmedAt: '2026-12-16T02:00:00Z' })
      }
      if (path.endsWith('/assets')) {
        assets.push({ id: assets.length + 1, role: searchParams.get('role') ?? '', relativePath: searchParams.get('path') ?? '',
          byteSize: req.postDataBuffer()?.length ?? 0 })
      }
    }
    await route.fulfill({ json: { code: 0, msg: 'ok', data } })
  })
  await page.goto('/admin/software?appId=1')
  const project = page.getByLabel('虚拟 GitLab 项目路径', { exact: true })
  await expect(project).toHaveValue('apps/demo')
  await page.getByLabel('已发布目标').selectOption('8')
  await page.getByRole('button', { name: '保存渠道目标' }).click()
  await expect(page.getByLabel('更新清单地址')).toBeVisible()
  expect(channels[0]).toMatchObject({ slug: 'windows-stable', virtualProjectPath: 'apps/demo', targetReleaseId: 8 })
  await page.getByLabel('渠道标识', { exact: true }).fill('preview')
  await expect(project).toHaveValue('apps/demo-preview')
  await page.getByRole('button', { name: /回填最近渠道/ }).click()
  await expect(project).toHaveValue('apps/demo')
  channels[0].virtualProjectPath = 'tools/new-path'
  await page.reload()
  await expect(project).toHaveValue('tools/new-path')
  await page.getByRole('button', { name: '使用默认路径' }).click()
  await expect(project).toHaveValue('apps/demo')
  await page.getByRole('button', { name: '恢复已保存路径' }).click()
  await expect(project).toHaveValue('tools/new-path')
  await page.screenshot({ path: testInfo.outputPath('source.png') })
  const conflict = page.getByRole('link', { name: /查看快照 #10/ })
  await expect(conflict).toBeVisible({ timeout: 90000 })
  await expect(page.getByText('待确认版本', { exact: true })).toHaveCount(1)
  await expect(page.getByLabel('机器版本号')).toHaveCount(1)
  await expect(page.getByLabel('机器版本号')).toHaveValue('1.4.3')
  await conflict.click()
  await expect(page).toHaveURL(/#update-snapshot-10$/)
  const remove = page.getByRole('button', { name: '删除更新草稿' })
  await remove.click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  expect(writes).toEqual([])
  await remove.click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(page.getByText('待确认版本', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '创建更新草稿' }).click()
  const form = page.locator('#update-snapshot-11')
  await expect(form.getByLabel('已发布安装包')).toHaveValue('13')
  await expect(form.getByLabel('安装包相对路径')).toHaveValue(pkg.fileName)
  const yml = `version: 1.4.3\nfiles:\n - url: app%20setup.exe\n   size: ${bytes.length}\n   sha512: ${digest('sha512').digest('base64')}\n`
  await form.locator('input[type=file]').setInputFiles([
    { name: pkg.fileName, mimeType: 'application/octet-stream', buffer: bytes },
    { name: 'latest.yml', mimeType: 'text/yaml', buffer: Buffer.from(yml) },
    { name: 'app setup.exe.blockmap', mimeType: 'application/octet-stream', buffer: Buffer.from('map') },
  ])
  await form.getByLabel('辅助文件路径或目录').fill('dist')
  await expect(form.getByLabel('安装包相对路径')).toHaveValue('dist/app setup.exe')
  const submit = form.getByRole('button', { name: '关联并上传' })
  await expect(submit).toBeDisabled()
  await form.getByRole('checkbox', { name: /NSIS/ }).check()
  await submit.click()
  await expect(form.locator('code')).toHaveCount(3)
  await expect(form.getByLabel('安装包相对路径')).toHaveValue('dist/app setup.exe')
  await expect(form.getByRole('checkbox', { name: /NSIS/ })).toHaveCount(0)
  expect(assets.map(a => [a.relativePath, a.role])).toEqual([
    ['dist/app setup.exe', 'INSTALLER'], ['dist/latest.yml', 'METADATA'], ['dist/app setup.exe.blockmap', 'BLOCKMAP'],
  ])
  expect(writes).toEqual(['DELETE /update-releases/10', 'POST /update-releases', 'POST /update-releases/11/package-assets',
    'POST /update-releases/11/assets', 'POST /update-releases/11/assets'])
})
