// @vitest-environment jsdom

import { cleanup, fireEvent, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  useCatalog: vi.fn(),
  useAuth: vi.fn(),
  queries: [] as Array<{ type: string; query: string }>,
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, children }: { to: string; params: Record<string, string>; children: ReactNode }) => (
    <a href={to.replace(/\$(\w+)/g, (_, name: string) => encodeURIComponent(params[name]))}>{children}</a>
  ),
  useSearch: () => ({}),
  useNavigate: () => vi.fn(),
}))

vi.mock('@/features/auth/use-auth', () => ({ useAuth: mocks.useAuth }))

vi.mock('react-i18next', async () => {
  const actual = await vi.importActual<typeof import('react-i18next')>('react-i18next')
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  }
})

vi.mock('@/features/catalog-search/use-capability-catalog', () => ({
  useCapabilityCatalog: (type: string, query: string) => {
    mocks.queries.push({ type, query })
    return mocks.useCatalog()
  },
}))

import { CatalogPage, McpCatalogPage, PluginCatalogPage } from './capability-catalog'

const baseItem = {
  id: 1,
  namespace: 'global',
  slug: 'demo',
  summary: 'summary',
  visibility: 'PUBLIC',
  status: 'ACTIVE',
  targets: [],
  primaryMetric: 0,
}

describe('CapabilityCatalogPage', () => {
  it('offers software in the same catalog and opens its actual detail page', () => {
    mocks.useAuth.mockReturnValue({ isAuthenticated: false, isLoading: false })
    mocks.useCatalog.mockReturnValue({ data: { items: [{ ...baseItem, type: 'SOFTWARE', coordinate: 'software:editor', slug: 'editor', displayName: 'Desktop Editor' }] }, isLoading: false, isError: false })
    const view = render(<CatalogPage />)
    fireEvent.click(view.getByRole('button', { name: 'catalog.types.software' }))
    expect(mocks.queries.at(-1)?.type).toBe('SOFTWARE')
    expect(view.getByRole('link', { name: 'Desktop Editor' }).getAttribute('href')).toBe('/software/apps/editor?returnTo=%2Fcatalog%3Ftype%3DSOFTWARE%26page%3D0')
  })

  it('pairs each software platform with its own latest version', () => {
    mocks.useCatalog.mockReturnValue({ data: { items: [{
      ...baseItem,
      type: 'SOFTWARE',
      coordinate: 'software:editor',
      displayName: 'Desktop Editor',
      version: 'v2.0',
      platformVersions: [
        { targetOs: 'WINDOWS', targetArch: 'X86_64', version: 'v2.0' },
        { targetOs: 'LINUX', targetArch: 'ARM64', targetDistro: 'ubuntu', version: '1.8 LTS' },
      ],
    }] } })

    const view = render(<CatalogPage />)
    expect(view.getByText('Windows · X86_64').nextElementSibling?.textContent).toBe('v2.0')
    expect(view.getByText('Linux · ARM64 · ubuntu').nextElementSibling?.textContent).toBe('1.8 LTS')
    expect(view.getAllByText('v2.0')).toHaveLength(1)
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.useAuth.mockReturnValue({ isAuthenticated: true, isLoading: false })
    mocks.queries.length = 0
    mocks.useCatalog.mockReturnValue({
      data: {
        items: [
          { ...baseItem, type: 'PLUGIN', coordinate: 'plugin:@global/demo', displayName: 'Plugin Demo', version: '1.2.0', targets: ['Claude Code'] },
          { ...baseItem, type: 'MCP', coordinate: 'mcp:@global/demo', displayName: 'MCP Demo', version: '2', targets: ['STREAMABLE_HTTP'] },
          { ...baseItem, type: 'SKILL', coordinate: 'skill:@global/demo', displayName: 'Skill Demo' },
        ],
      },
      isLoading: false,
      isError: false,
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('renders each sibling capability with its matching presentation', () => {
    const view = render(<CatalogPage />)

    expect(mocks.queries[0]).toEqual({ type: 'ALL', query: '' })
    expect(view.getByRole('link', { name: 'Plugin Demo' }).getAttribute('href')).toMatch(/^\/plugins\/global\/demo\?returnTo=/)
    expect(view.getByRole('link', { name: 'MCP Demo' }).getAttribute('href')).toMatch(/^\/mcp-servers\/global\/demo\?returnTo=/)
    expect(view.getByRole('link', { name: 'Skill Demo' })).toBeTruthy()
    expect(view.queryByText('catalog.description')).toBeNull()
  })

  it('preserves filters and grid view when opening details and clears a filtered search', () => {
    const view = render(<CatalogPage />)
    fireEvent.change(view.getByRole('searchbox'), { target: { value: 'demo' } })
    fireEvent.click(view.getByRole('button', { name: 'market.grid' }))
    const href = view.getByRole('link', { name: 'Plugin Demo' }).getAttribute('href')!
    expect(new URL(href, 'https://example.test').searchParams.get('returnTo')).toBe('/catalog?type=ALL&page=0&q=demo&view=grid')
    expect(view.getByRole('button', { name: 'market.grid' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(view.getByRole('button', { name: 'market.clear' }))
    expect(mocks.queries.at(-1)).toEqual({ type: 'ALL', query: '' })
    fireEvent.click(view.getByRole('button', { name: 'market.list' }))
    expect(view.getByRole('button', { name: 'market.list' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('starts dedicated routes with their domain filter', () => {
    renderToStaticMarkup(<PluginCatalogPage />)
    renderToStaticMarkup(<McpCatalogPage />)

    expect(mocks.queries).toEqual([
      { type: 'PLUGIN', query: '' },
      { type: 'MCP', query: '' },
    ])
  })

  it('updates the query and type filter from user input', () => {
    const view = render(<CatalogPage />)

    fireEvent.change(view.getByPlaceholderText('catalog.searchPlaceholder'), {
      target: { value: 'review' },
    })
    fireEvent.click(view.getByRole('button', { name: 'catalog.types.plugin' }))

    expect(mocks.queries).toContainEqual({ type: 'ALL', query: 'review' })
    expect(mocks.queries[mocks.queries.length - 1]).toEqual({ type: 'PLUGIN', query: 'review' })
  })

  it('renders loading, error, and empty states without cards', () => {
    mocks.useCatalog
      .mockReturnValueOnce({ data: undefined, isLoading: true, isError: false })
      .mockReturnValueOnce({ data: undefined, isLoading: false, isError: true })
      .mockReturnValueOnce({ data: { items: [] }, isLoading: false, isError: false })

    expect(renderToStaticMarkup(<CatalogPage />)).toContain('catalog.loading')
    expect(renderToStaticMarkup(<CatalogPage />)).toContain('catalog.error')
    expect(renderToStaticMarkup(<CatalogPage />)).toContain('market.noApps')
  })
})
