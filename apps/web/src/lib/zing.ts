import { useEffect } from 'react'

import { setLuluToken, trackLuluReady } from './api'

type ThemeListener = (mode: 'light' | 'dark') => void

interface ZingUse {
  getToken?: () => Promise<string>
  mode?: 'light' | 'dark'
  onChange?: (listener: ThemeListener) => void
}

interface Zing {
  use?(name: 'auth' | 'theme'): ZingUse
}

declare global {
  interface Window {
    zing?: Zing
  }
}

const REFRESH_MS = 10 * 60 * 1000

/**
 * Loads the app inside lulu's shell: takes the short-lived audience token and
 * mirrors the shell theme. Standalone runs simply do nothing here.
 */
export function useZing(onTheme: (mode: 'light' | 'dark') => void): void {
  useEffect(() => {
    const zing = window.zing
    if (!zing?.use) return
    let alive = true
    let timer: number | undefined

    const theme = zing.use('theme')
    if (theme?.mode) onTheme(theme.mode)
    theme?.onChange?.(onTheme)

    const auth = zing.use('auth')
    const pull = async () => {
      if (!auth?.getToken) return
      try {
        setLuluToken(await auth.getToken())
        if (alive) timer = window.setTimeout(pull, REFRESH_MS)
      } catch {
        // Keep trying: the shell may still be booting.
        if (alive) timer = window.setTimeout(pull, 5_000)
      }
    }
    trackLuluReady(pull())

    return () => {
      alive = false
      if (timer) window.clearTimeout(timer)
    }
  }, [onTheme])
}
