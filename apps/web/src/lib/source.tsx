import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

import { getConfig, setUnauthorizedHandler, whenLuluReady, type AppConfig, type SourceInfo } from './api'

interface SourceValue {
  config: AppConfig | null
  source: SourceInfo | null
  sourceId: string
  sources: SourceInfo[]
  loading: boolean
  error: string | null
  unauthorized: boolean
  reload: () => Promise<void>
  select: (id: string) => void
}

const SourceContext = createContext<SourceValue | null>(null)
const STORAGE = 'shelf.source'

export function SourceProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [sourceId, setSourceId] = useState(() => localStorage.getItem(STORAGE) ?? '')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [unauthorized, setUnauthorized] = useState(false)

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      await whenLuluReady()
      const next = await getConfig()
      setConfig(next)
      setUnauthorized(false)
      if (!next.sources.some((s) => s.id === sourceId)) {
        const firstUsable = next.sources.find((s) => s.health.ok) ?? next.sources[0]
        if (firstUsable) setSourceId(firstUsable.id)
      }
    } catch (err) {
      if ((err as { status?: number }).status === 401) setUnauthorized(true)
      else setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [sourceId])

  useEffect(() => {
    setUnauthorizedHandler(() => setUnauthorized(true))
    // Initial load; reload owns its own loading/error state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const select = useCallback((id: string) => {
    localStorage.setItem(STORAGE, id)
    setSourceId(id)
  }, [])

  const source = config?.sources.find((s) => s.id === sourceId) ?? null
  const value = useMemo<SourceValue>(
    () => ({
      config,
      source,
      sourceId: source?.id ?? '',
      sources: config?.sources ?? [],
      loading,
      error,
      unauthorized,
      reload,
      select,
    }),
    [config, source, loading, error, unauthorized, reload, select],
  )

  return <SourceContext.Provider value={value}>{children}</SourceContext.Provider>
}

export function useSource(): SourceValue {
  const value = useContext(SourceContext)
  if (!value) throw new Error('useSource outside SourceProvider')
  return value
}
