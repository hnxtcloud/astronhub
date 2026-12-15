import { expect, test } from '@playwright/test'
import { setEnglishLocale } from './helpers/auth-fixtures'

test.describe('Protected Routes (Real API)', () => {
  test.beforeEach(async ({ page }) => {
    await setEnglishLocale(page)
  })

  test('preserves the internal software destination for guests', async ({ page }) => {
    await page.goto('/catalog?type=SOFTWARE&q=reader')
    await page.getByRole('link', { name: 'Sign in to browse internal software' }).click()
    await expect(page).toHaveURL(/\/login\?returnTo=/)
    const destination = new URL(page.url()).searchParams.get('returnTo')
    expect(destination).toBe('/catalog?type=SOFTWARE&page=0&q=reader')

    await page.goto('/software')
    await expect(page).toHaveURL(/\/login\?returnTo=/)
    expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/software')

    const missingApp = '/software/apps/unknown-guest-software'
    await page.goto(missingApp)
    await page.getByRole('alert').getByRole('link', { name: 'Login' }).click()
    await expect(page).toHaveURL(/\/login\?returnTo=/)
    expect(new URL(page.url()).searchParams.get('returnTo')).toBe(missingApp)
  })

  test('redirects anonymous users from dashboard and admin routes', async ({ page }) => {
    await page.goto('/dashboard/publish')
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fdashboard%2Fpublish$/)

    await page.goto('/dashboard/governance')
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fdashboard%2Fgovernance$/)

    await page.goto('/dashboard/reviews')
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fdashboard%2Freviews$/)

    await page.goto('/admin/users')
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fadmin%2Fusers$/)
  })
})
