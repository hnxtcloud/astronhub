import { Suspense, useEffect, useRef, useState } from 'react'
import { Outlet, Link, useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import './market.css'
import { Menu, X } from 'lucide-react'
import { useAuth } from '@/features/auth/use-auth'
import { BrandMark } from '@/shared/components/brand-mark'
import { LanguageSwitcher } from '@/shared/components/language-switcher'
import { WorkspaceDensity } from '@/shared/components/workspace-density'
import { ThemeToggle } from '@/shared/components/theme-toggle'
import { UserMenu } from '@/shared/components/user-menu'
import { NotificationBell } from '@/features/notification/notification-bell'
import { dismissOpenOverlays } from '@/shared/lib/dismiss-open-overlays'
import { syncDocumentLanguage } from '@/shared/lib/document-language'
import { cn } from '@/shared/lib/utils'
import { DashboardSidebar, getSidebarGroups } from '@/pages/dashboard'
import { getAppHeaderClassName } from './layout-header-style'
import { AUTH_ENTRY_PATHS, SPLIT_AUTH_PATHS, getAppMainContentLayout, resolveAppMainContentPathname } from './layout-main-content'

const marketPaths = ['/catalog', '/plugins', '/mcp-servers', '/software', '/space', '/skills', '/search', '/suites', '/suite']

/**
 * Application shell shared by all routed pages.
 *
 * It owns the global header, footer, language switcher, auth-aware navigation, and suspense
 * fallback used while lazy route modules are loading.
 */
export function Layout() {
  const { t, i18n } = useTranslation()
  const { pathname, resolvedPathname } = useRouterState({
    select: (s) => ({
      pathname: s.location.pathname,
      resolvedPathname: s.resolvedLocation?.pathname,
    }),
  })
  const { user, isLoading } = useAuth()
  const [isHeaderElevated, setIsHeaderElevated] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const previousPathnameRef = useRef(pathname)
  const contentLayoutPathname = resolveAppMainContentPathname(pathname, resolvedPathname)
  const mainContentLayout = getAppMainContentLayout(contentLayoutPathname)
  const isAuthEntryRoute = AUTH_ENTRY_PATHS.includes(contentLayoutPathname as typeof AUTH_ENTRY_PATHS[number])
  const isSplitAuthRoute = SPLIT_AUTH_PATHS.includes(contentLayoutPathname as typeof SPLIT_AUTH_PATHS[number])
  const isXtPortal = contentLayoutPathname === '/' || marketPaths.some(path =>
    contentLayoutPathname === path || contentLayoutPathname.startsWith(path + '/'),
  )
  const usesXtDesign = isXtPortal || isSplitAuthRoute
  const showSidebar = ['/dashboard', '/settings', '/admin'].some(
    path => contentLayoutPathname === path || contentLayoutPathname.startsWith(path + '/'),
  )
  const filteredDashboardGroups = getSidebarGroups(user)

  useEffect(() => {
    syncDocumentLanguage(i18n.resolvedLanguage ?? i18n.language)
  }, [i18n.language, i18n.resolvedLanguage])

  useEffect(() => {
    const updateHeaderElevation = () => {
      setIsHeaderElevated(window.scrollY > 0)
    }

    updateHeaderElevation()
    window.addEventListener('scroll', updateHeaderElevation, { passive: true })

    return () => {
      window.removeEventListener('scroll', updateHeaderElevation)
    }
  }, [])

  // Pathname-only: search debounce on /search must not dismiss overlays mid-typing.
  useEffect(() => {
    if (previousPathnameRef.current === pathname) {
      return
    }
    previousPathnameRef.current = pathname
    dismissOpenOverlays()
  }, [pathname])

  const navItems: Array<{
    label: string
    to: string
    exact?: boolean
    auth?: boolean
  }> = [
    { label: t('market.home'), to: '/', exact: true },
    { label: t('catalog.title'), to: '/catalog' },
    { label: t('nav.publish'), to: '/dashboard/publish', auth: true },
    { label: t('nav.dashboard'), to: '/dashboard', auth: true },
  ]

  const isActive = (to: string, exact?: boolean) => {
    if (exact) return pathname === to
    if (to === '/catalog') {
      return marketPaths.some(
        (path) => pathname === path || pathname.startsWith(`${path}/`),
      )
    }
    if (to === '/dashboard') {
      return showSidebar && pathname !== '/dashboard/publish'
    }
    // Keep matching strict so parent dashboard paths do not highlight unrelated child links.
    return pathname === to
  }

  return (
    <div className={cn('relative flex min-h-screen flex-col text-foreground', usesXtDesign && 'xt-design')}
      style={{ background: usesXtDesign ? 'hsl(var(--background))' : 'var(--bg-page, hsl(var(--background)))' }}>
      {/* Header */}
      <header
        className={isSplitAuthRoute
          ? 'absolute right-5 top-4 z-50 flex items-center sm:right-10'
          : cn(getAppHeaderClassName(isHeaderElevated), isXtPortal && 'xt-portal-header')}
        style={isSplitAuthRoute ? undefined : { borderColor: 'hsl(var(--border))' }}
      >
        {!isSplitAuthRoute ? (
          <div className={cn(isXtPortal ? 'xt-content' : 'market-container',
            'flex items-center justify-between gap-1 sm:gap-4 lg:gap-6 xl:gap-12', showSidebar ? 'h-[60px]' : 'h-16')}>
            <Link to="/" className="flex shrink-0 items-center gap-2">
              <BrandMark className="h-8 w-8" alt="" />
              <span className={cn("text-[23px] font-bold tracking-tight", user && "max-sm:sr-only")}>xthub</span>
            </Link>

            <nav className={cn('hidden items-center text-sm', isXtPortal ? 'xt-portal-nav h-full flex-1 gap-2 lg:flex' :
              'h-full flex-1 gap-4 lg:flex xl:gap-6')} style={{ color: 'hsl(var(--text-secondary))' }}>
              {navItems.map((item) => {
                if (item.auth && !user) return null
                const active = isActive(item.to, item.exact)

                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    aria-current={active ? 'page' : undefined}
                    className={isXtPortal ? 'xt-line-tab' :
                      `flex h-full items-center border-b-2 px-1 hover:text-primary ${active ? 'border-[var(--xt-brand)] font-semibold text-primary' : 'border-transparent'}`}
                  >
                    {item.label}
                  </Link>
                )
              })}
            </nav>

            <div className="flex items-center gap-0 text-sm sm:gap-3" style={{ color: 'hsl(var(--text-secondary))' }}>
              {/* Compact navigation below lg */}
              <button
                type="button"
                className={cn('inline-flex items-center justify-center rounded-md p-2 transition-colors hover:bg-secondary/60 hover:text-foreground',
                  'lg:hidden')}
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                aria-expanded={mobileMenuOpen}
                aria-label={t(mobileMenuOpen ? 'layout.closeNavigation' : 'layout.openNavigation')}
              >
                {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
              {showSidebar && <WorkspaceDensity />}
              <ThemeToggle />
              <LanguageSwitcher className={isXtPortal ? 'xt-button-text' : undefined} />
              {user && <NotificationBell />}
              {isLoading ? null : user ? (
                <UserMenu user={user} />
              ) : (
                <Link
                  to="/login"
                  className={cn(
                    'inline-flex items-center px-2 transition-colors',
                    isXtPortal ? 'rounded-lg border border-primary px-3 py-1 font-semibold text-primary hover:bg-secondary' : 'rounded-md py-1.5 hover:bg-secondary/60 hover:text-foreground',
                  )}
                >
                  {t('nav.login')}
                </Link>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-4 text-sm text-muted-foreground">
            <ThemeToggle />
            <LanguageSwitcher className={usesXtDesign ? 'xt-button-text' : undefined} />
            {isLoading ? null : user ? (
              <UserMenu user={user} />
            ) : null}
          </div>
        )}
      </header>

      {/* Mobile nav dropdown */}
      {mobileMenuOpen && !isSplitAuthRoute ? (
        <div className={cn('sticky top-16 z-40 border-b bg-background/95 backdrop-blur', 'lg:hidden')}
          style={{ borderColor: 'hsl(var(--border))' }}>
          <nav className="flex flex-col px-4 py-3 gap-1">
            {navItems.map((item) => {
              if (item.auth && !user) return null
              const active = isActive(item.to, item.exact)
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-md px-3 py-2.5 text-sm font-medium transition-colors ${
                    active ? 'bg-secondary text-foreground' : 'hover:bg-secondary/60 hover:text-foreground'
                  }`}
                  style={active ? undefined : { color: 'hsl(var(--text-secondary))' }}
                  onClick={() => setMobileMenuOpen(false)}
                >
                  {item.label}
                </Link>
              )
            })}
          </nav>
        </div>
      ) : null}

      {/* Main content */}
      <main className={mainContentLayout.mainClassName}>
        <Suspense
          fallback={
            <div className="space-y-4 animate-fade-up">
              <div className="h-10 w-48 animate-shimmer rounded-lg" />
              <div className="h-5 w-72 animate-shimmer rounded-md" />
              <div className="h-64 animate-shimmer rounded-xl" />
            </div>
          }
        >
          <div className={mainContentLayout.contentClassName}>
            {showSidebar ? (
              <div className="flex flex-col gap-4 lg:flex-row lg:gap-5">
                <DashboardSidebar groups={filteredDashboardGroups} user={user} t={t} pathname={contentLayoutPathname} />
                <div className="flex-1 min-w-0">
                  <Outlet />
                </div>
              </div>
            ) : (
              <Outlet />
            )}
          </div>
        </Suspense>
      </main>

      {/* Footer */}
      {!isAuthEntryRoute ? (
        <footer className="border-t bg-card">
          <div className={cn(isXtPortal ? 'xt-content' : 'market-container', 'flex flex-wrap items-center gap-4 py-6 text-sm text-muted-foreground')}>
            <span className="mr-auto">{t('footer.copyright')}</span>
            <Link to="/privacy">{t('footer.privacy')}</Link>
            <Link to="/terms">{t('footer.terms')}</Link>
          </div>
        </footer>
      ) : null}
    </div>
  )
}
