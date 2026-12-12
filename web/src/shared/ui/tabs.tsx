import * as React from 'react'
import { cn } from '@/shared/lib/utils'

interface TabsProps {
  defaultValue?: string
  value?: string
  children: React.ReactNode
  className?: string
  onValueChange?: (value: string) => void
}

interface TabsContextValue {
  id: string
  value: string
  setValue: (value: string) => void
}

const TabsContext = React.createContext<TabsContextValue | undefined>(undefined)

export function Tabs({ defaultValue, value: controlledValue, children, className, onValueChange }: TabsProps) {
  const id = React.useId()
  const [internalValue, setInternalValue] = React.useState(defaultValue ?? '')
  const isControlled = controlledValue !== undefined
  const value = isControlled ? controlledValue : internalValue

  const handleValueChange = React.useCallback((nextValue: string) => {
    if (!isControlled) {
      setInternalValue(nextValue)
    }
    onValueChange?.(nextValue)
  }, [isControlled, onValueChange])

  return (
    <TabsContext.Provider value={{ id, value, setValue: handleValueChange }}>
      <div className={className}>{children}</div>
    </TabsContext.Provider>
  )
}

interface TabsListProps {
  children: React.ReactNode
  className?: string
  ariaLabel?: string
}

export function TabsList({ children, className, ariaLabel }: TabsListProps) {
  function moveFocus(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'))
    const current = tabs.findIndex(tab => tab === event.target)
    if (current < 0) return
    event.preventDefault()
    const offset = event.key === 'ArrowLeft' ? -1 : 1
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : (current + offset + tabs.length) % tabs.length
    tabs[index].focus()
    tabs[index].click()
  }
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={moveFocus}
      className={cn(
        'inline-flex max-w-full items-center gap-6 overflow-x-auto border-b text-sm',
        className
      )}
      style={{ borderColor: 'hsl(var(--border))' }}
    >
      {children}
    </div>
  )
}

interface TabsTriggerProps {
  value: string
  children: React.ReactNode
  className?: string
  disabled?: boolean
}

export function TabsTrigger({ value, children, className, disabled = false }: TabsTriggerProps) {
  const context = React.useContext(TabsContext)
  if (!context) throw new Error('TabsTrigger must be used within Tabs')

  const isActive = context.value === value

  return (
    <button
      type="button"
      role="tab"
      id={`${context.id}-tab-${value}`}
      aria-controls={`${context.id}-panel-${value}`}
      aria-selected={isActive}
      tabIndex={isActive ? 0 : -1}
      aria-disabled={disabled}
      disabled={disabled}
      onClick={() => context.setValue(value)}
      data-state={isActive ? 'active' : 'inactive'}
      className={cn(
        'inline-flex h-10 shrink-0 items-center justify-center whitespace-nowrap border-b-2 border-transparent text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
        isActive
          ? 'border-[var(--xt-brand)] font-semibold text-primary'
          : 'text-muted-foreground hover:text-foreground/80',
        className
      )}
    >
      {children}
    </button>
  )
}

interface TabsContentProps {
  value: string
  children: React.ReactNode
  className?: string
}

export function TabsContent({ value, children, className }: TabsContentProps) {
  const context = React.useContext(TabsContext)
  if (!context) throw new Error('TabsContent must be used within Tabs')

  if (context.value !== value) return null

  return <div role="tabpanel" id={`${context.id}-panel-${value}`} aria-labelledby={`${context.id}-tab-${value}`}
    className={cn('animate-fade-in', className)}>{children}</div>
}
