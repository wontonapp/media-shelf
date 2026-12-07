import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { CircleAlert, Check } from '../components/icons'

interface Toast {
  id: number
  text: string
  kind: 'ok' | 'error'
}

const ToastContext = createContext<(text: string, kind?: 'ok' | 'error') => void>(() => {})

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])

  const push = useCallback((text: string, kind: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random()
    setToasts((all) => [...all.slice(-2), { id, text, kind }])
    window.setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), 3600)
  }, [])

  const value = useMemo(() => push, [push])
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex flex-col items-center gap-2 px-4 md:bottom-8">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className="rise pointer-events-auto flex max-w-[min(420px,90vw)] items-center gap-2 rounded-full border border-border bg-card px-4 py-2.5 text-sm shadow-lg"
          >
            {toast.kind === 'ok' ? (
              <Check className="size-4 text-[var(--ok)]" aria-hidden />
            ) : (
              <CircleAlert className="size-4 text-[var(--destructive)]" aria-hidden />
            )}
            <span>{toast.text}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  return useContext(ToastContext)
}
