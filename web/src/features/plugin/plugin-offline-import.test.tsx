// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '@/i18n/config'
import { PluginOfflineImportPanel } from './plugin-offline-import'
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('previews a repository then imports only selected valid candidates', async () => {
 await i18n.changeLanguage('en')
 const writes: unknown[]=[]
 vi.stubGlobal('fetch',vi.fn(async(input: RequestInfo | URL, init?: RequestInit)=>{
  const url=String(input);let data:unknown={packageBytes:104857600,repositoryBytes:524288000,expandedBytes:2147483648,files:20000,candidates:100}
  if(url.includes('/projects?'))data={items:[],total:0,page:0,size:100}
  else if(url.includes('/imports?'))data={id:'scan-1',namespaceId:7,repository:true,expiresAt:'2026-12-01',candidates:[{id:'1',directory:'repo/a',runtime:'pi',nativeName:'pi-tools',version:'1.0.0',suggestedSlug:'pi-tools',status:'NEW_PLUGIN',inventoryJson:'{}',manifestJson:'{}'},{id:'2',directory:'repo/b',runtime:'codex',status:'INVALID',error:'manifest'}]}
  else if(url.endsWith('/apply')) {writes.push(JSON.parse(String(init?.body)));data={results:[{candidateId:'1',status:'IMPORTED',projectId:10,releaseId:11}]}}
  return new Response(JSON.stringify({code:0,data,msg:'ok'}),{status:200,headers:{'Content-Type':'application/json'}})
 }))
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 render(<QueryClientProvider client={client}><PluginOfflineImportPanel reviewer namespaces={[{id:7,displayName:'Team',status:'ACTIVE'}]} /></QueryClientProvider>)
 const importDetails = screen.getByText(i18n.t('pluginImport.title'), { selector: 'summary' }).closest('details')!
 expect(importDetails.open).toBe(false)
 fireEvent.click(screen.getByText(i18n.t('pluginImport.title'), { selector: 'summary' }))
 expect(screen.queryByText(i18n.t('pluginImport.repositoryPermission'))).toBeNull()
 fireEvent.change(screen.getByLabelText('Import namespace'),{target:{value:'7'}})
 fireEvent.click(screen.getByLabelText('Repository with multiple plugins'))
 expect(screen.getByText(i18n.t('pluginImport.repositoryPermission'))).toBeTruthy()
 fireEvent.change(screen.getByLabelText('Offline archive'),{target:{files:[new File(['bytes'],'plugins.tgz')]}})
 fireEvent.submit(screen.getByRole('button',{name:'Preview archive'}).closest('form')!)
 await waitFor(()=>expect(screen.getByText('pi-tools@1.0.0')).toBeTruthy(),{timeout:10000})
 fireEvent.click(screen.getByLabelText('Select pi-tools'))
 fireEvent.click(screen.getByRole('button',{name:'Import selected drafts'}))
 await waitFor(()=>expect(writes).toEqual([{selections:[{candidateId:'1',slug:'pi-tools',visibility:'PRIVATE'}]}]))
 await waitFor(()=>expect(screen.getByText(/Draft imported/)).toBeTruthy(),{timeout:10000})
 client.clear()
})

it('shares one editable target per package and retries only the failed hosts', async () => {
  await i18n.changeLanguage('en')
  const writes: unknown[] = []
  const candidates = ['codex', 'pi', 'claude-code'].map(runtime => ({
    id: runtime, runtime, directory: 'repo/a', nativeName: 'harness', version: '1.2.0', suggestedSlug: 'harness', status: 'NEW_PLUGIN',
  }))
  const projects = [
    { id: 1, namespaceId: 8, namespace: 'other', displayName: 'Other', slug: 'other', canManage: true, status: 'ACTIVE' },
    { id: 2, namespaceId: 7, namespace: 'team', displayName: 'Team project', slug: 'demo', canManage: true, status: 'ACTIVE' },
  ]
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    let data: unknown = {}
    if (url.pathname.endsWith('/imports')) data = { id: 'scan', namespaceId: 7, candidates, repository: false }
    if (url.pathname.endsWith('/projects')) {
      const page = Number(url.searchParams.get('page'))
      data = { items: [projects[page]], page, size: 1, total: 2 }
    }
    if (url.pathname.endsWith('/apply')) {
      writes.push(JSON.parse(String(init?.body)))
      data = { results: writes.length === 1
        ? [{ candidateId: 'codex', status: 'IMPORTED' }, { candidateId: 'pi', status: 'FAILED', error: 'missingResource' }, { candidateId: 'claude-code', status: 'IMPORTED' }]
        : [{ candidateId: 'pi', status: 'IMPORTED' }] }
    }
    return new Response(JSON.stringify({ code: 0, data, msg: 'ok' }), { headers: { 'Content-Type': 'application/json' } })
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><PluginOfflineImportPanel reviewer={false} embedded namespaceId={7} projectId={2}
    namespaces={[{ id: 7, displayName: 'Team', status: 'ACTIVE' }]} /></QueryClientProvider>)
  expect((screen.getByLabelText('Import namespace') as HTMLSelectElement).value).toBe('7')
  fireEvent.change(screen.getByLabelText('Offline archive'), { target: { files: [new File(['bytes'], 'harness.tgz')] } })
  fireEvent.submit(screen.getByRole('button', { name: 'Preview archive' }).closest('form')!)
  await screen.findByRole('option', { name: 'Team project (@team/demo)' })
  expect(screen.queryByRole('option', { name: /Other/ })).toBeNull()
  const target = screen.getByLabelText('Target project') as HTMLSelectElement
  expect(target.value).toBe('2')
  fireEvent.click(screen.getByLabelText('Select harness · Codex'))
  fireEvent.change(target, { target: { value: '' } })
  fireEvent.change(screen.getByLabelText('Import project slug'), { target: { value: 'shared' } })
  fireEvent.change(screen.getByLabelText(i18n.t('pluginManagement.visibility')), { target: { value: 'PUBLIC' } })
  fireEvent.click(screen.getByLabelText('Select harness · Pi'))
  fireEvent.click(screen.getByLabelText('Select harness · Claude Code'))
  const apply = screen.getByRole('button', { name: 'Import selected drafts' }) as HTMLButtonElement
  fireEvent.click(apply)
  await screen.findByText(/Import failed/)
  expect(screen.getByText(i18n.t('pluginImport.validation.missingResource'), { exact: false })).toBeTruthy()
  expect(writes[0]).toEqual({ selections: candidates.map(c => ({ candidateId: c.id, slug: 'shared', visibility: 'PUBLIC' })) })
  expect(target.disabled).toBe(true)
  expect((screen.getByLabelText('Select harness · Codex') as HTMLInputElement).disabled).toBe(true)
  await waitFor(() => expect(apply.disabled).toBe(false))
  fireEvent.click(apply)
  await waitFor(() => expect(writes[1]).toEqual({ selections: [{ candidateId: 'pi', slug: 'shared', visibility: 'PUBLIC' }] }))
  await waitFor(() => expect(screen.getAllByText(/Draft imported/)).toHaveLength(3))
  expect(apply.disabled).toBe(true)
  client.clear()
})

it('keeps same-name plugins in separate folders independent of the current project', async () => {
  await i18n.changeLanguage('en')
  const candidates = ['repo/a', 'repo/b'].map(directory => ({
    directory, id: directory, runtime: 'pi', nativeName: 'helpers', version: '1.2.0', suggestedSlug: 'helpers', status: 'NEW_PLUGIN',
  }))
  const projects = [{ id: 4, namespaceId: 7, namespace: 'team', displayName: 'Existing', slug: 'existing', canManage: true, status: 'ACTIVE' }]
  const writes: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    let data: unknown = {}
    if (url.includes('/imports?')) data = { id: 'multiple', namespaceId: 7, candidates, repository: true }
    else if (url.includes('/projects?')) data = { items: projects, page: 0, total: 1, size: 100 }
    else if (url.endsWith('/apply')) {
      writes.push(JSON.parse(String(init?.body)))
      data = { results: [] }
    }
    return new Response(JSON.stringify({ code: 0, data, msg: 'ok' }), { headers: { 'Content-Type': 'application/json' } })
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><PluginOfflineImportPanel embedded reviewer={false} namespaceId={7} projectId={4}
    namespaces={[{ id: 7, displayName: 'Team', status: 'ACTIVE' }]} /></QueryClientProvider>)
  fireEvent.change(screen.getByLabelText('Offline archive'), { target: { files: [new File(['bytes'], 'repo.zip')] } })
  fireEvent.click(screen.getByLabelText('Repository with multiple plugins'))
  fireEvent.submit(screen.getByRole('button', { name: 'Preview archive' }).closest('form')!)
  await screen.findAllByRole('option', { name: 'Existing (@team/existing)' })
  fireEvent.click(screen.getByLabelText('Select helpers · repo/a'))
  fireEvent.click(screen.getByLabelText('Select helpers · repo/b'))
  const apply = screen.getByRole('button', { name: 'Import selected drafts' }) as HTMLButtonElement
  expect(apply.disabled).toBe(true)
  const [first, second] = screen.getAllByLabelText('Import project slug')
  fireEvent.change(first, { target: { value: 'first' } })
  expect(apply.disabled).toBe(true)
  fireEvent.change(second, { target: { value: 'second' } })
  fireEvent.click(apply)
  await waitFor(() => expect(writes).toEqual([{ selections: [
    { candidateId: 'repo/a', slug: 'first', visibility: 'PRIVATE' },
    { candidateId: 'repo/b', slug: 'second', visibility: 'PRIVATE' },
  ] }]))
  client.clear()
})
