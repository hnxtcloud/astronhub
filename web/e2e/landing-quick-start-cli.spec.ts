import { expect, test } from '@playwright/test'
import { setEnglishLocale } from './helpers/auth-fixtures'

test.describe('Landing access methods (Real API)', () => {
  test.beforeEach(async ({ page }) => {
    await setEnglishLocale(page)
  })

  test('renders three access methods and exposes current CLI commands', async ({ page }) => {
    await page.goto('/')
    await page.locator('summary').filter({ hasText: 'Quick Start' }).click()

    const agentMode = page.getByRole('tab', { name: /Agent integration/ })
    const cliMode = page.getByRole('tab', { name: /\bCLI\b/ })
    const webMode = page.getByRole('tab', { name: /Web interface/ })

    await expect(agentMode).toBeVisible({ timeout: 15_000 })
    await expect(cliMode).toBeVisible()
    await expect(webMode).toBeVisible()
    await expect(agentMode).toHaveAttribute('aria-selected', 'true')

    await webMode.click()
    await expect(page.getByRole('tabpanel').getByRole('link')).toHaveAttribute('href', /\/catalog\?page=0/)
    await webMode.press('ArrowRight')
    await expect(cliMode).toHaveAttribute('aria-selected', 'true')
    await expect(agentMode).toHaveAttribute('aria-selected', 'false')
    await expect(webMode).toHaveAttribute('aria-selected', 'false')

    await expect(page.getByRole('tabpanel')).toContainText('--registry ' + new URL(page.url()).origin)
    await expect(page.getByText('npx -y @astron-team/skillhub@0.1.12 --version', { exact: true })).toBeVisible()
    await expect(page.getByText(/npx -y @astron-team\/skillhub@0\.1\.12 search weather/)).toBeVisible()
    await expect(page.getByText(/npx -y @astron-team\/skillhub@0\.1\.12 install @global\/weather/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'CLI docs' })).toHaveAttribute(
      'href',
      'https://github.com/iflytek/skillhub/tree/main/cli',
    )
  })

  test('agent views expose Registry configuration and implicit discovery', async ({ page }) => {
    await page.goto('/')
    await page.locator('summary').filter({ hasText: 'Quick Start' }).click()
    const origin = new URL(page.url()).origin

    const agent = page.getByRole('tab', { name: 'Agent integration' })
    await expect(agent).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tabpanel').locator('code')).toContainText(`${origin}/registry/skill.md`)
    await expect(page.getByRole('tabpanel').getByRole('link')).toHaveAttribute('href', `${origin}/registry/skill.md`)
    await page.getByText('Implicit discovery', { exact: true }).click()
    await expect(page.getByRole('tabpanel')).toContainText('Search the AstronHub registry')
    await expect(page.getByRole('tabpanel')).toContainText('@global/weather')

    const guideResponse = await page.request.get('/registry/skill.md')
    expect(guideResponse.status()).toBe(200)
    const guide = await guideResponse.text()
    expect(guide).toContain('name: skillhub-cli')
    expect(guide).toContain(
      'removing the trailing `/registry/skill.md` from the URL used to fetch this guide',
    )
    expect(guide).not.toContain('${SKILLHUB_PUBLIC_BASE_URL}')
    expect(guideResponse.headers()['cache-control']).toContain('no-cache')
    const extensionHostResponse = await page.request.get('/registry/skill.md', {
      headers: { Host: 'chrome-extension:evil;echo_injected' },
    })
    expect(extensionHostResponse.status()).toBe(400)
    const templateResponse = await page.request.get('/registry/skill.md.template')
    expect(templateResponse.status()).toBe(404)
  })
})
