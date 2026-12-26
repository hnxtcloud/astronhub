import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './tabs'

describe('Tabs components', () => {
  it('exports all tabs sub-components', () => {
    expect(Tabs).toBeDefined()
    expect(TabsList).toBeDefined()
    expect(TabsTrigger).toBeDefined()
    expect(TabsContent).toBeDefined()
  })

  it('exports Tabs as a named function', () => {
    expect(typeof Tabs).toBe('function')
    expect(Tabs.name).toBe('Tabs')
  })

  it('exports TabsList as a named function', () => {
    expect(typeof TabsList).toBe('function')
    expect(TabsList.name).toBe('TabsList')
  })

  it('exports TabsTrigger as a named function', () => {
    expect(typeof TabsTrigger).toBe('function')
    expect(TabsTrigger.name).toBe('TabsTrigger')
  })

  it('exports TabsContent as a named function', () => {
    expect(typeof TabsContent).toBe('function')
    expect(TabsContent.name).toBe('TabsContent')
  })

  it('renders semantic tablist, tab, and tabpanel roles', () => {
    const html = renderToStaticMarkup(
      createElement(Tabs, {
        defaultValue: 'web',
        children: [
          createElement(TabsList, {
            key: 'list',
            children: [
              createElement(TabsTrigger, { key: 'web', value: 'web', children: 'Web' }),
              createElement(TabsTrigger, { key: 'cli', value: 'cli', children: 'xthub-cli' }),
            ],
          }),
          createElement(TabsContent, { key: 'web-content', value: 'web', children: 'web command' }),
          createElement(TabsContent, { key: 'cli-content', value: 'cli', children: 'xthub-cli command' }),
        ],
      }),
    )

    expect(html).toContain('role="tablist"')
    expect(html).toContain('role="tab"')
    expect(html).toContain('aria-selected="true"')
    expect(html).toContain('aria-selected="false"')
    expect(html).toContain('role="tabpanel"')
  })
})
