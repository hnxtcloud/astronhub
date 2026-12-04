import { describe, expect, it, vi } from 'vitest'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: unknown }) => children,
  useNavigate: () => vi.fn(),
}))

vi.mock('react-i18next', async () => {
  const actual = await vi.importActual<typeof import('react-i18next')>('react-i18next')
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string) => key,
    }),
  }
})

vi.mock('lucide-react', () => ({
  Download: () => null,
  PackageOpen: () => null,
  Terminal: () => null,
  Shield: () => null,
  Users: () => null,
  GitBranch: () => null,
  Search: () => null,
  Settings: () => null,
}))

vi.mock('@/shared/components/landing-quick-start', () => ({
  LandingQuickStartSection: () => null,
}))

vi.mock('@/features/skill/skill-card', () => ({
  SkillCard: () => null,
}))

vi.mock('@/shared/components/skeleton-loader', () => ({
  SkeletonList: () => null,
}))

vi.mock('@/shared/hooks/use-skill-queries', () => ({
  useSearchSkills: () => ({
    data: { items: [] },
    isLoading: false,
  }),
}))

vi.mock('@/shared/hooks/use-in-view', () => ({
  useInView: () => ({ ref: vi.fn(), inView: true }),
}))

vi.mock('@/shared/lib/search-query', () => ({
  normalizeSearchQuery: (q: string) => q.trim(),
}))

vi.mock('@/shared/ui/button', () => ({
  Button: ({ children }: { children: unknown }) => children,
  buttonVariants: () => '',
}))

import { renderToStaticMarkup } from 'react-dom/server'
import { LandingPage } from './landing'

describe('LandingPage', () => {
  it('exports a named component function', () => {
    expect(typeof LandingPage).toBe('function')
  })

  it('offers shared discovery and publishing entrypoints', () => {
    const html = renderToStaticMarkup(<LandingPage />)

    expect(html).toContain('landing.hero.title')
    expect(html).toContain('landing.hero.exploreSkills')
    expect(html).toContain('publication.new')
    expect(html).toContain('landing.astronhubCli.trigger')
    expect(html).toMatch(/href="[^"]*\/registry\/cli\/astronhub-cli-[^"]+\.tgz" download=""/)
    expect(html).not.toContain('catalog.types.plugin')
  })

  it('puts resources before product explanations and keeps explanations collapsed', () => {
    const html = renderToStaticMarkup(<LandingPage />)

    expect(html.indexOf('home.popularTitle')).toBeLessThan(html.indexOf('landing.whySkillHub.title'))
    expect(html.indexOf('home.latestTitle')).toBeLessThan(html.indexOf('landing.whySkillHub.title'))
    expect(html).toContain('<details>')
    expect(html).not.toContain('<details open')
    expect(html).not.toContain('landing.scope.description')
    expect(html).not.toContain('home.popularDescription')
  })
})
