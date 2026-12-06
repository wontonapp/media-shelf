import { useEffect, useRef, useState } from 'react'

import { useTheme } from '../lib/theme'
import { Check, Monitor, Moon, Sun } from './icons'

const OPTIONS = [
  { value: 'system', label: '跟随系统', icon: Monitor },
  { value: 'light', label: '亮色', icon: Sun },
  { value: 'dark', label: '暗色', icon: Moon },
] as const

/** One placement and one shape across the family: top-right, three choices. */
export function ThemeMenu() {
  const { mode, dark, setMode } = useTheme()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const Current = mode === 'system' ? Monitor : dark ? Moon : Sun

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        className="icon-btn"
        aria-label="配色"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Current className="size-[18px]" />
      </button>
      {open && (
        <div className="rise absolute right-0 top-12 z-30 w-40 rounded-lg border border-border bg-card p-1 shadow-lg">
          {OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className="flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 text-sm hover:bg-accent"
              onClick={() => {
                setMode(option.value)
                setOpen(false)
              }}
            >
              <option.icon className="size-4 text-muted-foreground" />
              <span className="flex-1 text-left">{option.label}</span>
              {mode === option.value && <Check className="size-4" />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
