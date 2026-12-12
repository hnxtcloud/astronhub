import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/features/auth/use-auth'
import { canAccessGlobalReviewCenter } from '@/features/review/review-paths'
import { canViewGovernanceCenter } from '@/shared/lib/governance-access'
import { APP_SHELL_PAGE_CLASS_NAME } from '@/app/page-shell-style'
import { DashboardPageHeader } from '@/shared/components/dashboard-page-header'
import {
  Star, Heart, Package, Key, Shield, Flag, Globe, Server,
  UserCog, Lock, Bell, Clock, ChevronDown, ChevronRight, ChevronLeft, Users, Settings, Tag, ClipboardList, Monitor, Blocks,
} from 'lucide-react'

/**
 * Sidebar navigation groups for the Dashboard.
 *
 * Groups are rendered with a label divider; items within each group share visual spacing.
 * Admin-only items are filtered based on the user's platform roles.
 */

interface SidebarItem {
  key: string
  icon: React.ComponentType<{ className?: string }>
  label: string
  to: string
  admin?: boolean
  passwordCapability?: boolean
  role?: string
  review?: boolean
}

interface SidebarGroup {
  label?: string
  items: SidebarItem[]
}

export const SIDEBAR_GROUPS: SidebarGroup[] = [
  {
    label: 'sidebar.account',
    items: [
      { key: 'profile', icon: UserCog, label: 'sidebar.profile', to: '/settings/profile' },
      { key: 'security', icon: Lock, label: 'sidebar.security', to: '/settings/security', passwordCapability: true },
      { key: 'notifications', icon: Bell, label: 'sidebar.notifications', to: '/settings/notifications' },
    ],
  },
  {
    label: 'sidebar.skillsAndData',
    items: [
      { key: 'publications', icon: Package, label: 'publication.mine', to: '/dashboard/publications' },
      { key: 'plugins', icon: Blocks, label: 'pluginManagement.title', to: '/dashboard/plugins' },
      { key: 'mcpServers', icon: Server, label: 'sidebar.mcpServers', to: '/dashboard/mcp-servers' },
      { key: 'namespaces', icon: Globe, label: 'sidebar.namespaces', to: '/dashboard/namespaces' },
      { key: 'stars', icon: Star, label: 'sidebar.stars', to: '/dashboard/stars' },
      { key: 'subscriptions', icon: Heart, label: 'sidebar.subscriptions', to: '/dashboard/subscriptions' },
      { key: 'tokens', icon: Key, label: 'sidebar.tokens', to: '/dashboard/tokens' },
      { key: 'reviewProgress', icon: Clock, label: 'sidebar.reviewProgress', to: '/dashboard/review-progress' },
    ],
  },
  {
    label: 'sidebar.admin',
    items: [
      { key: 'governance', icon: Shield, label: 'sidebar.governance', to: '/dashboard/governance', admin: true },
      { key: 'reviews', icon: ClipboardList, label: 'user.menu.reviews', to: '/dashboard/reviews', review: true },
      { key: 'promotions', icon: Star, label: 'user.menu.promotions', to: '/dashboard/promotions', role: 'SKILL_ADMIN' },
      { key: 'reports', icon: Flag, label: 'sidebar.reports', to: '/dashboard/reports', role: 'SKILL_ADMIN' },
      { key: 'software', icon: Monitor, label: 'user.menu.softwareAdmin', to: '/admin/software', role: 'SOFTWARE_ADMIN' },
      { key: 'inspections', icon: ClipboardList, label: 'user.menu.softwareInspections', to: '/admin/software/inspections', role: 'SOFTWARE_ADMIN' },
      { key: 'softwareSettings', icon: Settings, label: 'user.menu.softwareSettings', to: '/admin/software/settings', role: 'SOFTWARE_ADMIN' },
      { key: 'users', icon: Users, label: 'user.menu.users', to: '/admin/users', role: 'USER_ADMIN' },
      { key: 'audit', icon: Clock, label: 'user.menu.auditLog', to: '/admin/audit-log', role: 'AUDITOR' },
      { key: 'labels', icon: Tag, label: 'user.menu.labels', to: '/admin/labels', role: 'SUPER_ADMIN' },
      { key: 'adminNamespaces', icon: Globe, label: 'user.menu.namespacesAdmin', to: '/admin/namespaces', role: 'SUPER_ADMIN' },
      { key: 'config', icon: Settings, label: 'user.menu.systemConfig', to: '/admin/system-config', role: 'SUPER_ADMIN' },
    ],
  },
]

export function getSidebarGroups(user: ReturnType<typeof useAuth>['user']) {
  const roles = user?.platformRoles ?? []
  return SIDEBAR_GROUPS.map(group => ({
    ...group,
    items: group.items.filter(item =>
      (!item.admin || canViewGovernanceCenter(roles))
      && (!item.review || canAccessGlobalReviewCenter(roles))
      && (!item.role || roles.includes('SUPER_ADMIN') || roles.includes(item.role))
      && (!item.passwordCapability || user?.canChangePassword === true),
    ),
  })).filter(group => group.items.length > 0)
}

/**
 * Overview cards for the Dashboard home.
 * Shown as a grid of quick-access cards linking to main sections.
 */
const OVERVIEW_CARDS = [
  { key: 'publications', icon: Package, label: 'publication.mine', to: '/dashboard/publications', desc: 'publication.manageDescription' },
  { key: 'tokens', icon: Key, label: 'overview.tokens', to: '/dashboard/tokens', desc: 'overview.tokensDesc' },
  { key: 'stars', icon: Star, label: 'overview.stars', to: '/dashboard/stars', desc: 'overview.starsDesc' },
  { key: 'profile', icon: UserCog, label: 'overview.profile', to: '/settings/profile', desc: 'overview.profileDesc' },
  { key: 'security', icon: Lock, label: 'overview.security', to: '/settings/security', desc: 'overview.securityDesc' },
] as const

/**
 * Dashboard home page with sidebar + overview cards.
 */
export function DashboardPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  return (
    <div className={APP_SHELL_PAGE_CLASS_NAME}>
      <DashboardPageHeader title={t('dashboard.title')} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {OVERVIEW_CARDS.filter((card) => card.key !== 'security' || user?.canChangePassword === true).map((card) => {
          const Icon = card.icon
          return (
            <Link
              key={card.key}
              to={card.to}
              className="group flex items-start gap-4 rounded-lg border bg-card p-5 transition-all duration-150 hover:bg-accent hover:border-border hover:shadow-sm"
            >
              <div className="flex-shrink-0 w-10 h-10 rounded-lg flex items-center justify-center bg-secondary">
                <Icon className="w-5 h-5" style={{ color: 'hsl(var(--foreground))' }} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-base font-semibold" style={{ color: 'hsl(var(--foreground))' }}>
                    {t(card.label)}
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 opacity-0 -translate-x-1 transition-all duration-150 group-hover:opacity-100 group-hover:translate-x-0" style={{ color: 'hsl(var(--muted-foreground))' }} />
                </div>
                <p className="mt-1 text-xs leading-relaxed" style={{ color: 'hsl(var(--text-secondary))' }}>
                  {t(card.desc)}
                </p>
              </div>
            </Link>
          )
        })}
      </div>
    </div>
  )
}

/** Reusable sidebar for dashboard and its sub-pages. */
export function DashboardSidebar({
  groups,
  user,
  t,
  pathname,
}: {
  groups: SidebarGroup[]
  user: ReturnType<typeof useAuth>['user']
  t: ReturnType<typeof useTranslation>['t']
  pathname: string
}) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const activeItem = groups.flatMap(group => group.items)
    .filter(item => pathname === item.to || pathname.startsWith(item.to + '/'))
    .sort((a, b) => b.to.length - a.to.length)[0]

  return (
    <aside className={`w-full shrink-0 ${collapsed ? 'lg:w-20' : 'lg:w-56'}`}>
      <div className="rounded-lg border bg-card lg:hidden">
        <button
          type="button"
          className="flex h-10 w-full items-center justify-between gap-3 px-3 text-sm font-medium"
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen(open => !open)}
        >
          <span>{t('dashboard.navigation')}</span>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {activeItem ? t(activeItem.label) : null}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${mobileOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </span>
        </button>
        {mobileOpen ? (
          <div className="grid grid-cols-2 gap-1 border-t p-2">
            {groups.flatMap(group => group.items).map(item => {
              const Icon = item.icon
              const isActive = item === activeItem
              return (
                <Link
                  key={item.key}
                  to={item.to}
                  className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium ${isActive ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent'}`}
                  onClick={() => setMobileOpen(false)}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{t(item.label)}</span>
                </Link>
              )
            })}
          </div>
        ) : null}
      </div>

      <div className="hidden rounded-lg border bg-card p-2 lg:sticky lg:top-20 lg:block lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
      <button type="button" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}
        aria-label={t('dashboard.navigation')} title={t('dashboard.navigation')}
        className="ml-auto flex h-8 w-full items-center justify-center rounded-md text-muted-foreground hover:bg-secondary">
        {!collapsed && <span className="mr-auto px-3 text-sm">{t('dashboard.navigation')}</span>}
        {collapsed ? <ChevronRight size={16}/> : <ChevronLeft size={16}/>}
      </button>
      {!collapsed && <div className="flex items-center gap-3 px-3 py-2 mb-4">
        {user?.avatarUrl ? (
          <img src={user.avatarUrl} alt={user.displayName} className="h-8 w-8 rounded-full border border-border/60" />
        ) : (
          <div className="h-8 w-8 rounded-full bg-secondary flex items-center justify-center text-xs font-semibold" style={{ color: 'hsl(var(--foreground))' }}>
            {user?.displayName?.charAt(0) ?? '?'}
          </div>
        )}
        <div className="min-w-0">
          <div className="text-sm font-semibold truncate" style={{ color: 'hsl(var(--foreground))' }}>
            {user?.displayName}
          </div>
          <div className="text-xs truncate" style={{ color: 'hsl(var(--muted-foreground))' }}>
            {user?.email}
          </div>
          <div className="text-xs truncate" style={{ color: 'hsl(var(--muted-foreground))' }}>
            {t('dashboard.userId')}: {user?.userId}
          </div>
        </div>
      </div>}

      {/* Nav groups */}
      {groups.map((group) => (
        <div key={group.label ?? 'top'} className="mb-4">
          {!collapsed && group.label && (
            <div className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wider" style={{ color: 'hsl(var(--muted-foreground))' }}>
              {t(group.label)}
            </div>
          )}
          <nav className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon
              const isActive = item === activeItem
              return (
                <Link
                  key={item.key}
                  to={item.to}
                  title={t(item.label)}
                  aria-label={t(item.label)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-md ${collapsed ? 'justify-center' : ''} text-sm font-medium transition-colors duration-150 ${
                    isActive ? 'bg-accent' : 'hover:bg-accent'
                  }`}
                  style={{ color: isActive ? 'hsl(var(--primary))' : 'hsl(var(--text-secondary))' }}
                >
                  <Icon className="w-4 h-4 flex-shrink-0" />
                  {!collapsed && <span>{t(item.label)}</span>}
                </Link>
              )
            })}
          </nav>
        </div>
      ))}
      </div>
    </aside>
  )
}
