import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ search: vi.fn(), editor: vi.fn(), task: vi.fn(), mcp: vi.fn(), navigate: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({ Link: () => null, useNavigate: () => mocks.navigate, useSearch: () => mocks.search() }))
vi.mock('react-i18next', async () => ({ ...await vi.importActual<typeof import('react-i18next')>('react-i18next'), useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/publication/publication-editor', () => ({ PublicationEditor: (props: unknown) => { mocks.editor(props); return null } }))
vi.mock('@/features/publication/publication-api', () => ({ usePublicationTask: () => mocks.task() }))
vi.mock('@/features/mcp/mcp-publication', () => ({ McpPublication: (props: unknown) => { mocks.mcp(props); return null } }))
vi.mock('@/shared/components/dashboard-page-header', () => ({ DashboardPageHeader: () => null }))
import { PublishPage } from './publish'
describe('PublishPage compatibility', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.search.mockReturnValue({}); mocks.task.mockReturnValue({}) })
  it('preserves namespace and visibility from old update links', () => {
    mocks.search.mockReturnValue({ namespace: ' team-ai ', visibility: 'private', resubmitSkill: 'example', resubmitVersion: '1.0.0' })
    renderToStaticMarkup(createElement(PublishPage))
    expect(mocks.editor.mock.calls[0][0]).toMatchObject({ prefill: { namespace: 'team-ai', visibility: 'PRIVATE', slug: 'example' } })
  })
  it('leaves new publications to use their owning domain defaults', () => {
    renderToStaticMarkup(createElement(PublishPage))
    expect(mocks.editor.mock.calls[0][0].prefill).toBeUndefined()
  })
  it('reopens an owned task from its persistent link', () => {
    mocks.search.mockReturnValue({ task: 'saved-task' })
    renderToStaticMarkup(createElement(PublishPage))
    expect(mocks.editor.mock.calls[0][0].taskId).toBe('saved-task')
  })
  it('opens an MCP revision inside the unified publication tabs', () => {
    mocks.search.mockReturnValue({ tab: 'MCP', entryId: 17 })
    const html = renderToStaticMarkup(createElement(PublishPage))
    expect(html.match(/role="tab"/g)).toHaveLength(4)
    expect(mocks.mcp.mock.calls[0][0]).toEqual({ entryId: 17 })
    expect(mocks.editor).not.toHaveBeenCalled()
  })
  it('selects the saved software type for older task URLs', () => {
    mocks.search.mockReturnValue({ task: 'software-task' })
    mocks.task.mockReturnValue({ data: { draft: { type: 'SOFTWARE' } } })
    renderToStaticMarkup(createElement(PublishPage))
    expect(mocks.editor.mock.calls[0][0]).toMatchObject({ type: 'SOFTWARE', taskId: 'software-task' })
  })
  it('starts a fresh publication without the finished task or its prefill', () => {
    mocks.search.mockReturnValue({ task: 'done-task', tab: 'SKILL', namespace: 'team', slug: 'example', resubmitSkill: 'example', resubmitVersion: '1.0.0' })
    renderToStaticMarkup(createElement(PublishPage))
    const { onNew } = mocks.editor.mock.calls[0][0] as { onNew: () => void }
    onNew()
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/dashboard/publish', search: { tab: 'SKILL' } })
  })
})
