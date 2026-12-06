import { useEffect, useRef, type ReactNode } from 'react'
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'

import type { ApiError } from '../lib/api'

export function Spinner({ className = '' }: { className?: string }) {
  return <Loader2 className={`size-5 animate-spin text-muted-foreground ${className}`} aria-hidden />
}

export function LoadingBlock({ label = '加载中' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground" role="status">
      <Spinner /> {label}
    </div>
  )
}

export function ErrorBox({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  const detail = error.status ? `HTTP ${error.status} · ${error.code}` : error.code
  return (
    <div className="mx-auto max-w-md px-4 py-12 text-center">
      <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-full bg-[var(--seal-soft)]">
        <AlertCircle className="size-5 text-[var(--seal)]" aria-hidden />
      </div>
      <p className="text-[15px] leading-relaxed">{error.message}</p>
      {onRetry && (
        <button type="button" className="btn btn-secondary mx-auto mt-5" onClick={onRetry}>
          <RefreshCw className="size-4" aria-hidden /> 重试
        </button>
      )}
      <details className="mt-6 text-left text-xs text-muted-foreground">
        <summary className="cursor-pointer text-center">详情</summary>
        <p className="mt-2 rounded-md bg-muted px-3 py-2 font-mono">{detail}</p>
      </details>
    </div>
  )
}

export function EmptyState({
  title,
  hint,
  action,
  icon,
}: {
  title: string
  hint?: string
  action?: ReactNode
  icon?: ReactNode
}) {
  return (
    <div className="mx-auto max-w-sm px-6 py-16 text-center">
      {icon && <div className="mx-auto mb-4 text-muted-foreground">{icon}</div>}
      <p className="text-[15px] font-medium">{title}</p>
      {hint && <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{hint}</p>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  )
}

/** Infinite-scroll sentinel. */
export function Sentinel({ onHit, enabled }: { onHit: () => void; enabled: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!enabled || !ref.current) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) onHit()
    }, { rootMargin: '900px' })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [onHit, enabled])
  return <div ref={ref} className="h-6" aria-hidden />
}
