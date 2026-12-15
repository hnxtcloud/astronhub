import { useLayoutEffect, useState } from 'react'
import { Check, Rows } from 'lucide-react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { useTranslation } from 'react-i18next'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'

const storageKey = 'xthub-workspace-density'
const options = ['compact', 'standard', 'comfortable'] as const

function readDensity() {
  try {
    const saved = localStorage.getItem(storageKey)
    return options.find(option => option === saved) ?? 'standard'
  } catch {
    return 'standard'
  }
}

/** Scope the preference to the console, including dialogs portalled outside the shell. */
export function WorkspaceDensity() {
  const { t } = useTranslation()
  const [density, setDensity] = useState(readDensity)
  useLayoutEffect(() => {
    const root = document.documentElement
    const previous = root.dataset.density
    root.dataset.density = density
    return () => {
      if (previous) root.dataset.density = previous
      else delete root.dataset.density
    }
  }, [density])
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="grid h-8 w-8 place-items-center rounded hover:bg-secondary"
          aria-label={t('density.label')} title={t('density.label')}>
          <Rows size={17} aria-hidden/>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <Menu.RadioGroup value={density} onValueChange={value => {
          const next = options.find(option => option === value)
          if (!next) return
          setDensity(next)
          try { localStorage.setItem(storageKey, next) } catch { /* Storage can be disabled. */ }
        }}>
          {options.map(option => (
            <Menu.RadioItem key={option} value={option}
              className="flex cursor-pointer items-center justify-between gap-3 rounded px-2 py-2 text-sm focus:bg-accent focus:outline-none">
              {t('density.' + option)}
              <Menu.ItemIndicator><Check size={16} aria-hidden/></Menu.ItemIndicator>
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
