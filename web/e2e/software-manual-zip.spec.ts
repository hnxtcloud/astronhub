import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { setEnglishLocale } from './helpers/auth-fixtures'
import { csrfHeaders } from './helpers/csrf'
import { registerSession } from './helpers/session'

/**
 * Ticket 04 core flow — software application / release / manual ZIP upload /
 * confirm / publish / download against real services. The worker validates the
 * archive structure before an administrator confirms its manual metadata.
 */
const RUN_ID = 'e2e-20261019-100450'
const FILE_NAME = 'manual-software.zip'
const INSTALLER = readFileSync(new URL('./fixtures/software-guest-test.zip', import.meta.url))
const SW_ADMIN_USER = process.env.E2E_SW_ADMIN_USERNAME ?? 'e2e_sw_admin_20261019'
const SW_ADMIN_PW = process.env.E2E_SW_ADMIN_PASSWORD ?? ''
const APP_SLUG = `${RUN_ID}-app-${randomUUID().slice(0, 8)}`
const APP_NAME = `Guest download test ${APP_SLUG}`
const DISPLAY_VERSION = '1.0.0'

async function loginAs(page: Page, username: string, password: string) {
  const resp = await page.context().request.post('/api/v1/auth/local/login', {
    data: { username, password },
    headers: await csrfHeaders(page),
  })
  expect(resp.ok(), `login as ${username} should succeed`).toBeTruthy()
}

test.describe('Software manual ZIP management (Real API)', () => {
  test('admin creates app/release, uploads ZIP, confirms and publishes, catalog serves download', async ({ page, browser }) => {
    test.setTimeout(300_000)
    await setEnglishLocale(page)
    await loginAs(page, SW_ADMIN_USER, SW_ADMIN_PW)

    // -- create application ----------------------------------------------------
    await page.goto('/admin/software')
    await expect(page.getByRole('heading', { name: 'Software management' })).toBeVisible()
    await page.getByRole('button', { name: 'New application' }).click()
    await page.locator('#software-app-slug').fill(APP_SLUG)
    await page.locator('#software-app-name').fill(APP_NAME)
    await page.locator('#software-app-description').fill(`manual zip flow for ${RUN_ID}`)
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    const appRow = page.locator('tr', { hasText: APP_SLUG }).first()
    await expect(appRow).toBeVisible({ timeout: 30_000 })

    // -- open releases and create one -------------------------------------------
    await appRow.getByRole('button', { name: 'Releases' }).click()
    await expect(page.getByText(new RegExp(`Releases of`))).toBeVisible()
    await page.getByRole('button', { name: 'New release' }).first().click()
    await page.locator('#software-release-version').fill(DISPLAY_VERSION)
    await page.locator('#software-release-notes').fill(`manual zip release for ${RUN_ID}`)
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText(DISPLAY_VERSION).first()).toBeVisible({ timeout: 30_000 })

    // -- upload manual ZIP (chunked) --------------------------------------------
    await page.getByRole('button', { name: 'Upload package' }).last().click()
    const dialog = page.getByRole('dialog')
    await dialog.locator('#software-upload-file').setInputFiles({
      name: FILE_NAME, mimeType: 'application/zip', buffer: INSTALLER,
    })
    const uploaded = page.waitForResponse(response =>
      response.url().includes('/api/v1/admin/software/uploads/') && response.url().endsWith('/complete'))
    await dialog.getByRole('button', { name: 'Upload', exact: true }).click()
    const completion = await uploaded
    expect(completion.ok()).toBeTruthy()
    const { data: { packageRevisionId } } = await completion.json()
    const packageRow = page.locator('tr', { hasText: FILE_NAME })
    await expect(packageRow).toBeVisible({ timeout: 60_000 })
    await expect.poll(async () => {
      const inspections = await page.request.get('/api/v1/admin/software/inspections?size=100')
      expect(inspections.ok()).toBeTruthy()
      const { data: { items } } = await inspections.json()
      return items.find((item: { packageRevisionId: number }) => item.packageRevisionId === packageRevisionId)?.status
    }, { timeout: 60_000 }).toBe('METADATA_FAILED')

    // -- confirm metadata (manual, no inspector) ---------------------------------
    await packageRow.getByRole('button', { name: 'Confirm' }).click()
    const confirmDialog = page.getByRole('dialog')
    await confirmDialog.locator('#metadata-displayVersion').fill(DISPLAY_VERSION)
    await confirmDialog.locator('#metadata-originalFullVersion').fill(DISPLAY_VERSION)
    await confirmDialog.locator('#metadata-targetOs').selectOption('WINDOWS')
    await confirmDialog.locator('#metadata-targetArch').selectOption('X86_64')
    await confirmDialog.locator('#metadata-applicabilityNote').fill('Test fixture')
    await confirmDialog.getByRole('button', { name: 'Confirm' }).click()
    await expect(packageRow.getByRole('button', { name: 'Publish' })).toBeVisible({ timeout: 30_000 })

    // -- publish package, then publish the app -----------------------------------
    await packageRow.getByRole('button', { name: 'Publish' }).click()
    await expect(packageRow.getByText(/Published/i).first()).toBeVisible({ timeout: 30_000 })

    const appRowAgain = page.getByRole('region', { name: APP_SLUG, exact: true })
    await appRowAgain.getByRole('button', { name: 'Publish', exact: true }).click()
    await expect(appRowAgain.getByRole('button', { name: 'Take down' })).toBeVisible({ timeout: 30_000 })

    // -- guests can discover and download published software after opt-in ------
    const anonCtx = await browser.newContext({ acceptDownloads: true })
    const anonReq = anonCtx.request
    expect((await anonReq.get('/api/v1/software/apps')).status(), 'anonymous catalog must be 401')
      .toBe(401)
    const anonPage = await anonCtx.newPage()
    await setEnglishLocale(anonPage)
    const appPath = `/software/apps/${APP_SLUG}`
    expect((await anonReq.get(`/api/v1${appPath}`)).status()).toBe(404)

    const guestAccess = page.getByRole('checkbox', { name: 'Allow guest browsing and downloads' })
    await expect(guestAccess).not.toBeChecked()
    await guestAccess.click()
    await expect(guestAccess).toBeChecked()
    await expect(guestAccess).toBeEnabled()
    await anonPage.goto('/')
    await anonPage.getByRole('link', { name: APP_NAME }).click()
    await expect(anonPage).toHaveURL(new RegExp(appPath))
    const guestDownload = anonPage.getByRole('link', { name: 'Download', exact: true })
    const downloadUrl = await guestDownload.getAttribute('href') ?? ''
    expect(downloadUrl).toMatch(/^\/api\/v1\/software\/packages\/\d+\/download$/)
    const [guestFile] = await Promise.all([
      anonPage.waitForEvent('download'),
      guestDownload.click(),
    ])
    expect(readFileSync(await guestFile.path())).toEqual(INSTALLER)
    const partial = await anonReq.get(downloadUrl, { headers: { Range: 'bytes=1-4' } })
    expect(partial.status()).toBe(206)
    expect(await partial.body()).toEqual(INSTALLER.subarray(1, 5))

    await guestAccess.click()
    await expect(guestAccess).not.toBeChecked()
    await expect(guestAccess).toBeEnabled()
    expect((await anonReq.head(downloadUrl)).status()).toBe(404)
    expect((await anonReq.get(downloadUrl)).status()).toBe(404)
    expect((await anonReq.get(`/api/v1${appPath}`)).status()).toBe(404)
    await anonPage.reload()
    await expect(anonPage.getByRole('link', { name: 'Download', exact: true })).toHaveCount(0)
    await anonCtx.close()

    const userCtx = await browser.newContext()
    const userPage = await userCtx.newPage()
    await setEnglishLocale(userPage)
    await registerSession(userPage, test.info())
    const catalog = await userPage.context().request.get('/api/v1/software/apps?size=50')
    expect(catalog.ok(), `logged-in catalog -> ${catalog.status()}`).toBeTruthy()
    const catalogItems = (((await catalog.json()).data ?? {}).items ?? []) as Array<{ slug: string }>
    expect(catalogItems.map((item) => item.slug)).toContain(APP_SLUG)

    await userPage.goto(`/software/apps/${APP_SLUG}`)
    await expect(userPage.getByText(DISPLAY_VERSION).first()).toBeVisible({ timeout: 30_000 })
    const downloadButton = userPage.getByRole('button', { name: /download/i }).first()
    await expect(downloadButton).toBeVisible({ timeout: 30_000 })
    const [download] = await Promise.all([
      userPage.waitForEvent('download', { timeout: 60_000 }),
      downloadButton.click(),
    ])
    expect(readFileSync(await download.path())).toEqual(INSTALLER)
    await userCtx.close()
  })

  test('non-admin cannot open admin software pages or APIs', async ({ page }) => {
    test.setTimeout(120_000)
    await setEnglishLocale(page)
    await registerSession(page, test.info())
    const resp = await page.context().request.get('/api/v1/admin/software/apps')
    expect(resp.status(), 'plain user listing admin apps must be forbidden').toBe(403)
    await page.goto('/admin/software')
    await expect(page).not.toHaveURL(/\/admin\/software/)
  })
})
