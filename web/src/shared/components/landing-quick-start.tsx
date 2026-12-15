import { Link } from '@tanstack/react-router'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui/tabs'
import { useTranslation } from 'react-i18next'
import { Bot, Check, Copy, Terminal, UserRound } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useCopyToClipboard } from '@/shared/lib/clipboard'
import { resolvePublicRegistryUrl } from '@/shared/lib/registry-url'

type LandingQuickStartTabId = 'agent' | 'human' | 'cli'

const tabIcons: Record<LandingQuickStartTabId, LucideIcon> = {
  agent: Bot,
  human: UserRound,
  cli: Terminal,
}

function getAppBaseUrl(): string {
  if (typeof window === 'undefined') return ''
  return resolvePublicRegistryUrl(
    window.__SKILLHUB_RUNTIME_CONFIG__?.appBaseUrl,
    `${window.location.protocol}//${window.location.host}`,
  )
}

function CompactCopyButton({ text }: { text: string }) {
  const { t } = useTranslation()
  const [copied, copy] = useCopyToClipboard()
  const label = copied ? (t('copyButton.copied') || 'Copied') : (t('copyButton.copy') || 'Copy')

  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await copy(text)
        } catch (error) {
          console.error('Failed to copy:', error)
        }
      }}
      aria-label={label}
      title={label}
      className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md border border-border bg-card text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
    </button>
  )
}

function Command({ text }: { text: string }) {
  return (
    <div className="relative rounded-md border border-border bg-muted py-3 pl-4 pr-14">
      <code className="block whitespace-pre-wrap break-all font-mono text-sm leading-6">{text}</code>
      <CompactCopyButton text={text} />
    </div>
  )
}

const cli = 'npx -y @astron-team/skillhub@0.1.12'
const methods = ['agent', 'human', 'cli'] as const

export function LandingQuickStartSection() {
  const { t } = useTranslation()
  const baseUrl = getAppBaseUrl()
  const guide = `${baseUrl}/registry/skill.md`
  return (
    <section className="border-t py-6">
      <details>
        <summary className="xt-section-title cursor-pointer rounded-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring">
          {t('landing.quickStart.title')}
        </summary>
        <Tabs defaultValue="agent" className="mt-4">
          <TabsList ariaLabel={t('landing.quickStart.title')} className="w-full">
            {methods.map(method => {
              const Icon = tabIcons[method]
              return (
                <TabsTrigger key={method} value={method} className="gap-2">
                  <Icon className="h-4 w-4" aria-hidden />
                  {t(`landing.quickStart.tabs.${method}`)}
                </TabsTrigger>
              )
            })}
          </TabsList>
          <TabsContent value="agent" className="space-y-4 pt-4 text-sm">
            <p>{t('landing.quickStart.agent.description')}</p>
            <Command text={t('landing.quickStart.agent.commandTemplate', { url: guide })} />
            <a className="block break-all text-primary hover:underline" href={guide}>{guide}</a>
            <details>
              <summary className="cursor-pointer font-medium">{t('landing.quickStart.discovery')}</summary>
              <p className="mt-2 leading-6 text-muted-foreground">{t('landing.quickStart.discoveryExample')}</p>
            </details>
          </TabsContent>
          <TabsContent value="human" className="space-y-4 pt-4 text-sm">
            <p>{t('landing.quickStart.webGuide')}</p>
            <Link className="inline-block text-primary hover:underline" to="/catalog" search={{ page: 0 }}>
              {t('catalog.title')}
            </Link>
          </TabsContent>
          <TabsContent value="cli" className="space-y-4 pt-4 text-sm">
            <p>{t('landing.quickStart.cli.description')}</p>
            <Command text={t('landing.quickStart.cli.command')} />
            <p>{t('landing.quickStart.cliExample')}</p>
            <Command text={`${cli} --version`} />
            <Command text={`${cli} search weather --registry ${baseUrl}`} />
            <Command text={`${cli} install @global/weather --registry ${baseUrl}`} />
            <a className="inline-block text-primary hover:underline" href="https://github.com/iflytek/skillhub/tree/main/cli">
              {t('landing.quickStart.cliDocs')}
            </a>
          </TabsContent>
        </Tabs>
      </details>
    </section>
  )
}
