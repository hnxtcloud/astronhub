import { withBasePath } from '@/shared/lib/base-path'
import { cn } from '@/shared/lib/utils'

interface BrandMarkProps {
  className?: string
  imageClassName?: string
  alt?: string
}

/**
 * Reuses the site favicon as the brand mark.
 */
export function BrandMark({ className, imageClassName, alt = 'xthub' }: BrandMarkProps) {
  return (
    <span className={cn('inline-flex items-center justify-center overflow-hidden rounded-xl', className)}>
      <img
        src={withBasePath('/favicon.svg')}
        alt={alt}
        className={cn('h-full w-full object-contain', imageClassName)}
      />
    </span>
  )
}
