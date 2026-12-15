import type React from 'react'
import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { MarketBanner } from '@/shared/components/market-banner'
import { BrandMark } from '@/shared/components/brand-mark'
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
      <div className="grid min-h-svh w-full bg-background xl:grid-cols-[2fr_3fr]">
        <aside className="market-hero sticky top-0 hidden h-svh flex-col overflow-auto border-r text-foreground xl:flex">
          <a
            href={withBasePath('/')}
            className="absolute left-12 top-10 z-20 inline-flex items-center gap-2 text-sm font-medium text-zinc-700 transition-colors hover:text-zinc-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current dark:text-zinc-300 dark:hover:text-white 2xl:left-16"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            {t('authShell.backHome')}
          </a>

          <div className="relative z-10 space-y-4 px-12 pt-28 2xl:px-16">
            <div className="flex items-center gap-3 text-base font-semibold">
              <BrandMark className="h-8 w-8" alt="" />
              {t('authShell.eyebrow')}
            </div>
            <h2 className="text-2xl font-semibold">{t('market.title')}</h2>
            <p className="max-w-lg text-sm text-muted-foreground">{t('catalog.description')}</p>
          </div>
          <div className="pointer-events-none relative min-h-48 flex-1 [&>svg]:w-full" aria-hidden="true">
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
