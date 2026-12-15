// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { LandingPage } from './landing'

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), searchSkills: vi.fn() }))
const { navigate } = mocks
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useNavigate: () => navigate,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/shared/components/landing-quick-start', () => ({ LandingQuickStartSection: () => null }))
vi.mock('@/shared/hooks/use-skill-queries', () => ({ useSearchSkills: mocks.searchSkills }))
vi.mock('@/features/skill/skill-card', () => ({ SkillCard: () => null }))
vi.mock('@/features/catalog-search/use-capability-catalog', () => ({
  useCapabilityCatalog: () => ({
    data: { items: Object.entries({ SOFTWARE: 'v2.0 Enterprise', MCP: '4', SKILL: '1.2.3', PLUGIN: '2.3.4' }).map(([type, version]) => ({
      type, version, coordinate: type, displayName: type, namespace: 'org', slug: 'demo', targets: [], primaryMetric: 5,
    })) },
  }),
}))

describe('LandingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.searchSkills.mockReturnValue({ data: { items: [] }, isLoading: false, isError: false })
  })
  afterEach(cleanup)

  it('presents all four types with their own metrics and retains the CLI and publication entrypoints', () => {
    const view = render(<LandingPage />)
    expect(view.getAllByRole('article')).toHaveLength(4)
    expect(view.getByRole('link', { name: 'SOFTWARE' }).getAttribute('href')).toBe('/software/apps/demo?returnTo=%2F')
    expect(view.getByText(/market.copies/)).toBeTruthy()
    expect(view.getByRole('link', { name: 'publication.new' }).getAttribute('href')).toBe('/dashboard/publish')
    expect(view.getByText('landing.astronhubCli.trigger').closest('a')?.hasAttribute('download')).toBe(true)
  })

  it('shows the latest version or revision on each market card', () => {
    const view = render(<LandingPage />)

    for (const [type, version] of Object.entries({ SOFTWARE: 'v2.0 Enterprise', MCP: 'r4', SKILL: 'v1.2.3', PLUGIN: 'v2.3.4' })) {
      const card = view.getByRole('link', { name: type }).closest('article')
      expect(view.getByText(version).closest('article')).toBe(card)
    }
  })

  it('passes the normalized query and chosen category to the catalog', () => {
    const view = render(<LandingPage />)
    fireEvent.change(view.getByRole('searchbox'), { target: { value: ' editor ' } })
    fireEvent.submit(view.getByRole('search'))
    expect(navigate).toHaveBeenCalledWith({ to: '/catalog', search: { type: undefined, q: 'editor', page: 0 } })
    fireEvent.click(view.getByRole('button', { name: 'catalog.types.software' }))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/catalog', search: { type: 'SOFTWARE', q: 'editor', page: 0 } })
  })

  it('opens an all-type task search independently of the current draft', () => {
    const view = render(<LandingPage />)
    fireEvent.change(view.getByRole('searchbox'), { target: { value: 'old' } })
    fireEvent.click(view.getByRole('button', { name: 'market.code' }))
    expect(navigate).toHaveBeenCalledWith({ to: '/catalog', search: { type: undefined, q: 'market.code', page: 0 } })
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    expect(document.activeElement).toBe(view.getByRole('searchbox'))
  })

  it('keeps empty and failed lists distinct and retries only the failed list', () => {
    const retry = vi.fn()
    mocks.searchSkills.mockReturnValueOnce({ isLoading: false, isError: true, refetch: retry })
    const view = render(<LandingPage />)

    expect(view.getByRole('status').textContent).toBe('landing.recommendations.error')
    expect(view.getByText('landing.recommendations.empty')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'landing.recommendations.retry' }))
    expect(retry).toHaveBeenCalledOnce()
  })
})
