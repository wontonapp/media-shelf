import { setVariant } from 'kubai-icons-react'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

type Mode = 'light' | 'dark' | 'system'

interface ThemeValue {
  mode: Mode
  dark: boolean
  setMode: (mode: Mode) => void
}

const ThemeContext = createContext<ThemeValue | null>(null)
const STORAGE = 'shelf.theme'
const LIGHT_META = '#f5f6f8'
const DARK_META = '#15171a'

function systemDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>(() => {
    const stored = localStorage.getItem(STORAGE)
    return stored === 'light' || stored === 'dark' ? stored : 'system'
  })
  const [dark, setDark] = useState(() => (mode === 'system' ? systemDark() : mode === 'dark'))

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => {
      const next = mode === 'system' ? query.matches : mode === 'dark'
      setDark(next)
      document.documentElement.classList.toggle('dark', next)
      document.documentElement.style.colorScheme = next ? 'dark' : 'light'
      setVariant(document.documentElement, 'color')
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next ? DARK_META : LIGHT_META)
    }
    update()
    if (mode !== 'system') return
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [mode])

  const setMode = useCallback((next: Mode) => {
    if (next === 'system') localStorage.removeItem(STORAGE)
    else localStorage.setItem(STORAGE, next)
    setModeState(next)
  }, [])

  const value = useMemo(() => ({ mode, dark, setMode }), [mode, dark, setMode])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext)
  if (!value) throw new Error('useTheme outside ThemeProvider')
  return value
}

/** Called by the lulu shell: follows the shell until the user picks a mode. */
export function useShellTheme() {
  const { setMode } = useTheme()
  return useCallback(
    (mode: 'light' | 'dark') => {
      if (!localStorage.getItem(STORAGE)) setMode(mode)
    },
    [setMode],
  )
}
