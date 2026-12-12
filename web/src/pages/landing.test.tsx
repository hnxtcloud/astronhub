// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { LandingPage } from './landing'

const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => children,
  useNavigate: () => navigate,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/shared/components/landing-quick-start', () => ({ LandingQuickStartSection: () => null }))
vi.mock('@/features/catalog-search/use-capability-catalog', () => ({
  useCapabilityCatalog: () => ({
    data: { items: ['SOFTWARE', 'MCP', 'SKILL', 'PLUGIN'].map(type => ({
      type, coordinate: type, displayName: type, namespace: 'org', slug: 'demo', targets: [], primaryMetric: 5,
    })) },
  }),
}))

describe('LandingPage', () => {
  afterEach(cleanup)

  it('presents all four types with their own metrics and retains the CLI and publication entrypoints', () => {
    const view = render(<LandingPage />)
    expect(view.getAllByRole('article')).toHaveLength(4)
    expect(view.getByRole('link', { name: 'SOFTWARE' }).getAttribute('href')).toBe('/software/apps/demo?returnTo=%2F')
    expect(view.getByText(/market.copies/)).toBeTruthy()
    expect(view.getByText('publication.new')).toBeTruthy()
    expect(view.getByText('landing.astronhubCli.trigger').closest('a')?.hasAttribute('download')).toBe(true)
  })

  it('passes the normalized query and chosen category to the catalog', () => {
    const view = render(<LandingPage />)
    fireEvent.change(view.getByRole('searchbox'), { target: { value: ' editor ' } })
    fireEvent.submit(view.getByRole('search'))
    expect(navigate).toHaveBeenCalledWith({ to: '/catalog', search: { type: undefined, q: 'editor', page: 0 } })
    fireEvent.click(view.getByRole('button', { name: 'catalog.types.software' }))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/catalog', search: { type: 'SOFTWARE', q: 'editor', page: 0 } })
  })
})
