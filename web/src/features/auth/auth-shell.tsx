import type React from 'react'
import { ArrowLeft, Layers } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { MarketBanner } from '@/shared/components/market-banner'
import { withBasePath } from '@/shared/lib/base-path'
import { cn } from '@/shared/lib/utils'

interface AuthShellProps {
  children: React.ReactNode
  className?: string
}

/** Shared theme-aware product introduction and form layout for login and registration. */
export function AuthShell({ children, className }: AuthShellProps) {
  const { t } = useTranslation()

  return (
    <section className={cn('relative w-full', className)}>
      <a
        href={withBasePath('/')}
        className="absolute left-5 top-5 z-20 inline-flex items-center gap-2 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring xl:hidden"
      >
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        {t('authShell.backHome')}
      </a>
      <div className="grid min-h-svh w-full bg-background xl:grid-cols-[53fr_47fr]">
        <aside className="sticky top-0 hidden h-svh overflow-hidden border-r market-hero text-foreground xl:block">
          <a
            href={withBasePath('/')}
            className="absolute left-12 top-10 z-20 inline-flex items-center gap-2 text-sm font-medium text-zinc-700 transition-colors hover:text-zinc-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current dark:text-zinc-300 dark:hover:text-white 2xl:left-16"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            {t('authShell.backHome')}
          </a>

          <div className="relative z-10 space-y-4 px-12 pt-[20vh] 2xl:px-16">
            <div className="flex items-center gap-2 text-lg font-semibold">
              <Layers aria-hidden className="h-7 w-7 text-[var(--xt-brand)]"/>星枢 AstronHub
            </div>
            <h2 className="text-4xl font-semibold">{t('market.title')}</h2>
            <p className="max-w-lg text-base text-muted-foreground">{t('catalog.description')}</p>
          </div>
          <div className="absolute inset-x-0 bottom-[8%] h-[40%] [&>svg]:w-full">
            <MarketBanner/>
          </div>
        </aside>

        <div className="flex min-h-svh items-start justify-center px-5 pb-8 pt-20 sm:px-10 xl:px-12 xl:py-24">
          <div className="w-full max-w-[500px]">
            {children}
          </div>
        </div>
      </div>
    </section>
  )
}
