import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { setEnglishLocale } from './helpers/auth-fixtures'

test.describe('Landing Navigation (Real API)', () => {
  test.beforeEach(async ({ page }) => {
    await setEnglishLocale(page)
  })

  test('submits the hero search to the unified catalog', async ({ page }) => {
    await page.goto('/')

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 })

    const searchInput = page.getByRole('searchbox')
    await searchInput.fill('agent ops')
    await searchInput.press('Enter')

    await expect(page).toHaveURL(/\/catalog\?q=agent(\+|%20)ops&page=0$/)
  })

  test('redirects anonymous publish attempts to login', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('link', { name: 'Publish content' }).click()
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fdashboard%2Fpublish$/)
  })

  test('keeps the landing page within a 390px viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test('downloads xthub-cli and copies commands for the current site', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('./')
    const downloadLink = page.getByRole('link', { name: 'Download xthub-cli' })
    const siteUrl = new URL('./', page.url())
    const archiveUrl = new URL((await downloadLink.getAttribute('href')) ?? '', siteUrl)
    expect(archiveUrl.href).toMatch(/\/registry\/cli\/xthub-cli-[^/]+\.tgz$/)
    expect(archiveUrl.href.startsWith(siteUrl.href)).toBe(true)
    const latest = await page.request.get(new URL('registry/cli/xthub-cli/latest.json', siteUrl).href)
    expect(latest.ok()).toBe(true)
    const { version, byteSize, sha256 } = await latest.json()
    expect(archiveUrl.pathname.endsWith(`/xthub-cli-${version}.tgz`)).toBe(true)

    const downloadEvent = page.waitForEvent('download')
    await downloadLink.click()
    const download = await downloadEvent
    expect(download.suggestedFilename()).toMatch(/^xthub-cli-.+\.tgz$/)
    const archive = await readFile(await download.path())
    expect([...archive.subarray(0, 2)]).toEqual([0x1f, 0x8b])
    expect(archive.byteLength).toBe(byteSize)
    expect(createHash('sha256').update(archive).digest('hex')).toBe(sha256)

    const guideButton = page.getByRole('button', { name: 'Install guide' })
    await guideButton.click()
    const dialog = page.getByRole('dialog', { name: 'Install xthub-cli' })
    await expect(dialog.getByText('Requires Node.js 22 or later and npm.')).toBeVisible()
    await expect(dialog.getByRole('link', { name: 'Download package (.tgz)' })).toHaveAttribute('href', archiveUrl.pathname)

    await dialog.getByRole('button', { name: 'Copy install command' }).click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
      `npm install --global "${archiveUrl.href}"`,
    )
    await dialog.getByRole('button', { name: 'Copy site setup command' }).click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
      `xthub config set skillRegistry "${siteUrl.href}"`,
    )
    await dialog.getByRole('button', { name: 'Copy self-update command' }).click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('xthub self-update')

    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(guideButton).toBeFocused()
  })
})
