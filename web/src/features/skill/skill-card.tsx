import type { SkillSummary } from '@/api/types'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/features/auth/use-auth'
import { useStarredIdSet } from '@/features/social/use-star'
import { Card } from '@/shared/ui/card'
import { NamespaceBadge } from '@/shared/components/namespace-badge'
import { getHeadlineVersion } from '@/shared/lib/skill-lifecycle'
import { formatCompactCount } from '@/shared/lib/number-format'
import { formatRelativeTime } from '@/shared/lib/format-relative-time'
import { cn } from '@/shared/lib/utils'
import { Bookmark, ShieldCheck, User, Clock } from 'lucide-react'

interface SkillCardProps {
  skill: SkillSummary
  onClick?: () => void
  highlightStarred?: boolean
  variant?: 'card' | 'landing'
}

/**
 * Reusable card for displaying one skill in lists such as landing, namespace, search, and stars.
 */
export function SkillCard({ skill, onClick, highlightStarred = true, variant = 'card' }: SkillCardProps) {
  const { t, i18n } = useTranslation()
  const { isAuthenticated } = useAuth()
  // Batch highlight via shared ['skills','stars'] — never N× useStar per grid row.
  const { starredIds } = useStarredIdSet(highlightStarred && isAuthenticated)
  const showStarredHighlight = highlightStarred && isAuthenticated && starredIds.has(skill.id)
  const headlineVersion = getHeadlineVersion(skill)
  const isInteractive = typeof onClick === 'function'
  const isLanding = variant === 'landing'
  const complianceItems = skill.complianceSnapshot?.items?.filter((item) => item.standard || item.controlId) ?? []
  const downloadCount = isLanding ? skill.downloadCount.toLocaleString('en-US') : formatCompactCount(skill.downloadCount)
  const displayStarCount = isLanding ? skill.starCount.toLocaleString('en-US') : skill.starCount
  const downloadLabel = t('skillCard.downloads', { value: downloadCount })
  const starLabel = t('skillCard.stars', { count: skill.starCount })
  const ratingLabel = t('skillCard.rating', { rating: skill.ratingAvg?.toFixed(1) ?? '0.0' })

  return (
    <Card
      className={cn(
        'group relative h-full cursor-pointer overflow-hidden rounded-lg border bg-card p-4 shadow-none transition-colors hover:border-primary/40 hover:bg-secondary/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 focus-visible:ring-offset-2',
        isLanding && 'rounded-none border-x-0 border-t-0 border-border bg-transparent px-4 py-3 last:border-b-0 hover:border-border hover:bg-[hsl(var(--xt-tint))]',
      )}
      style={isLanding ? { boxShadow: 'none' } : { borderColor: 'hsl(var(--border-card))' }}
      onClick={onClick}
      onKeyDown={(event) => {
        if (!isInteractive) {
          return
        }

        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onClick()
        }
      }}
      role={isInteractive ? 'link' : undefined}
      tabIndex={isInteractive ? 0 : undefined}
    >
      <div className="flex h-full flex-col">
        <div className={cn('mb-3 flex items-start justify-between gap-3', isLanding && 'mb-1 gap-4')}>
          <div className="min-w-0">
            <h3 className="break-words font-semibold text-base group-hover:text-primary transition-colors duration-150" style={{ color: 'hsl(var(--foreground))' }}>
              {skill.displayName}
            </h3>
          </div>
          {isLanding ? (
            <span className="max-w-[45%] truncate text-sm text-muted-foreground" title={`@${skill.namespace}`}>
              @{skill.namespace}
            </span>
          ) : (
            <div className="flex items-center gap-2">
              <NamespaceBadge type="TEAM" name={`@${skill.namespace}`} />
            </div>
          )}
        </div>

        {skill.summary && (
          <p
            className={cn(
              'skill-card-summary mb-3 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]',
              isLanding && 'text-sm lg:mb-2 lg:min-h-0 lg:max-h-none lg:[-webkit-line-clamp:2]',
            )}
            title={skill.summary}
          >
            {skill.summary}
          </p>
        )}

        {complianceItems.length > 0 ? (
          <div className="mb-4 flex flex-wrap gap-1.5">
            {complianceItems.slice(0, 2).map((item, index) => (
              <span
                key={`${item.standard ?? 'standard'}-${item.controlId ?? index}`}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300',
                  isLanding && 'text-sm',
                )}
                title={item.title}
              >
                <ShieldCheck className="h-3 w-3" />
                {[item.standard, item.controlId].filter(Boolean).join(' · ')}
              </span>
            ))}
            {complianceItems.length > 2 ? (
              <span className={cn('rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground', isLanding && 'text-sm')}>
                +{complianceItems.length - 2}
              </span>
            ) : null}
          </div>
        ) : null}

        <div className={cn('mt-auto flex items-center gap-4 text-xs text-muted-foreground', isLanding && 'flex-wrap gap-y-1 text-sm tabular-nums')}>
          {headlineVersion && (
                <span className={cn('rounded-md bg-secondary/60 px-2.5 py-1 font-mono', isLanding && 'rounded-[var(--xt-radius-s)] px-2 py-0 text-xs')}>
              v{headlineVersion.version}
            </span>
          )}
          <span className="flex items-center gap-1 text-muted-foreground" title={downloadLabel} aria-label={downloadLabel}>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M9 19l3 3m0 0l3-3m-3 3V10" />
            </svg>
            {downloadCount}
          </span>
          <span
            className={`flex items-center gap-1 ${showStarredHighlight ? 'font-semibold text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}
            title={starLabel}
            aria-label={starLabel}
          >
            <Bookmark className={`w-3.5 h-3.5 ${showStarredHighlight ? 'fill-current' : ''}`} />
            {displayStarCount}
          </span>
          {skill.ratingAvg !== undefined && skill.ratingCount > 0 && (
            <span className={cn('flex items-center gap-1', isLanding ? 'xt-rating' : 'text-amber-800 dark:text-amber-400')} title={ratingLabel} aria-label={ratingLabel}>
              <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
                <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
              </svg>
              {skill.ratingAvg.toFixed(1)}
            </span>
          )}
        </div>
        {(skill.ownerDisplayName || skill.updatedAt) && (
          <div className={cn(
            'mt-2 flex items-center gap-3 border-t border-border/50 pt-2 text-xs text-muted-foreground',
            isLanding && 'flex-wrap gap-y-1 text-sm lg:mt-1 lg:border-0 lg:pt-0',
          )}>
            {skill.ownerDisplayName && (
              <span className="flex items-center gap-1">
                <User className="w-3 h-3" />
                {skill.ownerDisplayName}
              </span>
            )}
            {skill.updatedAt && (
              <span className="flex items-center gap-1">
                <Clock className="w-3 h-3" />
                {formatRelativeTime(skill.updatedAt, i18n.language)}
              </span>
            )}
          </div>
        )}
      </div>
    </Card>
  )
}
