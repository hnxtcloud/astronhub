import { useState, type CSSProperties } from 'react'
import { buildApiUrl } from '@/api/client'
import { Blocks, Bot, Braces, Cable, BarChart3, Database, FileText, GitBranch, Globe, Monitor, Palette, Sparkles, Terminal } from 'lucide-react'
import type { CapabilityCatalogItem } from '@/api/types'
import { cn } from '@/shared/lib/utils'

const defaults = { SOFTWARE: Monitor, SKILL: Sparkles, PLUGIN: Blocks, MCP: Cable }
const categories = [
  [/git|commit|branch/, GitBranch],
  [/sql|database|redis/, Database],
  [/pdf|word|doc|markdown/, FileText],
  [/data|chart|excel|sheet/, BarChart3],
  [/browser|web|search|chrome/, Globe],
  [/terminal|shell|cli|bash/, Terminal],
  [/code|python|java|node|dev/, Braces],
  [/figma|design|image|draw/, Palette],
  [/agent|chat|bot/, Bot],
] as const
const hues = [168, 211, 257, 193, 331, 29, 151, 230]

/** Stable local fallback artwork. No external logo requests or implied publisher verification. */
export function ApplicationIcon({ type, slug, size = 'card', appId, iconVersion }: {
  type: CapabilityCatalogItem['type']
  slug: string
  appId?: number
  iconVersion?: string | null
  size?: 'row' | 'card' | 'detail'
}) {
  const [failed, setFailed] = useState<string>()
  const src = type === 'SOFTWARE' && appId && iconVersion
    ? buildApiUrl(`/api/v1/software/apps/${appId}/icon/${encodeURIComponent(iconVersion)}`) : undefined
  const key = (slug || type).toLowerCase()
  const hash = Array.from(type + key).reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 0)
  const Icon = categories.find(([pattern]) => pattern.test(key))?.[1] ?? defaults[type]
  return (
    <span aria-hidden="true" style={{ '--icon-hue': hues[hash % hues.length] } as CSSProperties}
      className={cn('grid shrink-0 place-items-center overflow-hidden', src && failed !== src ? 'bg-transparent' : 'market-icon', {
        row: 'h-10 w-10 rounded-[10px]',
        card: 'h-14 w-14 rounded-[14px]',
        detail: 'h-14 w-14 rounded-[14px] sm:h-24 sm:w-24 sm:rounded-[22px]',
      }[size])}>
      {src && failed !== src
        ? <img src={src} alt="" className="h-full w-full object-contain" onError={() => setFailed(src)} />
        : <Icon className="h-[55%] w-[55%]" strokeWidth={1.85}/>}
    </span>
  )
}
