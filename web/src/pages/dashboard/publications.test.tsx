// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '@/i18n/config'
import { PublicationsPage } from './publications'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}))

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const skill = { type: 'SKILL', resourceId: 1, namespace: 'team', slug: 'sample', name: 'Sample skill', version: '1.0.0', visibility: 'PRIVATE' }
const plugin = { type: 'PLUGIN', resourceId: 2, namespace: 'team', slug: 'blocks', name: 'Blocks plugin', version: '1.2.0', visibility: 'PRIVATE' }

/** 记录请求路径；内容列表按 type 过滤，任务列表固定返回一条插件草稿。 */
function stubApi() {
  const requests: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    requests.push(url.pathname + url.search)
    let data: unknown = { items: [], total: 0, page: 0, size: 20 }
    if (url.pathname.endsWith('/publications/content')) {
      const type = url.searchParams.get('type')
      const items = [skill, plugin].filter(item => type === 'ALL' || item.type === type)
      data = { items, total: items.length, page: 0, size: 20 }
    } else if (url.pathname.endsWith('/publications')) {
      data = { items: [{ id: 'task-1', status: 'DRAFT', fileName: 'blocks.zip', draft: { type: 'PLUGIN', name: 'Draft blocks' },
        progress: { results: [], warnings: [] } }], total: 1, page: 0, size: 20 }
    }
    return Response.json({ code: 0, data, msg: 'ok' })
  }))
  return requests
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><PublicationsPage /></QueryClientProvider>)
  return client
}

it('filters published content by type tabs and resets the page when switching', async () => {
  await i18n.changeLanguage('en')
  const requests = stubApi()
  const client = renderPage()
  const filters = await screen.findByRole('tablist', { name: 'Content type' })
  expect(within(filters).getAllByRole('tab').map(tab => tab.textContent)).toEqual(['All types', 'Skill', 'Plugin', 'Software', 'MCP'])
  expect(within(filters).getByRole('tab', { name: 'All types' }).getAttribute('aria-selected')).toBe('true')
  expect(await screen.findByText('Sample skill')).toBeTruthy()
  expect(screen.getByText('Blocks plugin')).toBeTruthy()
  expect(requests).toContain('/api/web/publications/content?type=ALL&page=0')

  fireEvent.click(within(filters).getByRole('tab', { name: 'Plugin' }))
  expect(within(filters).getByRole('tab', { name: 'Plugin' }).getAttribute('aria-selected')).toBe('true')
  expect(within(filters).getByRole('tab', { name: 'All types' }).getAttribute('aria-selected')).toBe('false')
  await waitFor(() => expect(requests).toContain('/api/web/publications/content?type=PLUGIN&page=0'))
  await waitFor(() => expect(screen.queryByText('Sample skill')).toBeNull())
  expect(await screen.findByText('Blocks plugin')).toBeTruthy()
  client.clear()
})

it('switches between content and tasks and only shows type filters for content', async () => {
  await i18n.changeLanguage('en')
  const requests = stubApi()
  const client = renderPage()
  const views = await screen.findByRole('tablist', { name: 'My publications' })
  await screen.findByText('Sample skill')
  expect(screen.getByRole('tablist', { name: 'Content type' })).toBeTruthy()

  fireEvent.click(within(views).getByRole('tab', { name: 'Tasks' }))
  expect(within(views).getByRole('tab', { name: 'Tasks' }).getAttribute('aria-selected')).toBe('true')
  await waitFor(() => expect(requests).toContain('/api/web/publications?page=0'))
  expect(await screen.findByText('Draft blocks')).toBeTruthy()
  expect(screen.queryByRole('tablist', { name: 'Content type' })).toBeNull()
  expect(screen.queryByText('Sample skill')).toBeNull()

  fireEvent.click(within(views).getByRole('tab', { name: 'Content' }))
  expect(await screen.findByText('Sample skill')).toBeTruthy()
  expect(screen.getByRole('tablist', { name: 'Content type' })).toBeTruthy()
  client.clear()
})
