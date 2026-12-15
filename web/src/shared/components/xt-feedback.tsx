import { Attention, Loading } from '@icon-park/react'
import type { ReactNode } from 'react'
import { Button } from '@/shared/ui/button'

export function XtLoading({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2 px-4 py-4 text-sm text-muted-foreground">
      <Loading size={16} className="inline-flex shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true" />
      {children}
    </p>
  )
}

export function XtLoadError({ children, retryLabel, onRetry }: {
  children: ReactNode
  retryLabel: string
  onRetry: () => void
}) {
  return (
    <div className="xt-status-error m-4 flex flex-wrap items-center justify-between gap-2 px-4 py-2">
      <p role="status" className="flex items-center gap-2 text-sm">
        <Attention size={16} className="inline-flex shrink-0" aria-hidden="true" />
        {children}
      </p>
      <Button type="button" size="sm" variant="outline" className="xt-button-outline" onClick={onRetry}>
        {retryLabel}
      </Button>
    </div>
  )
}
