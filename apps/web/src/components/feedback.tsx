import { useEffect, useRef, type ReactNode } from 'react'
import { CircleAlert, LoaderCircle, RotateCw } from './icons'

import type { ApiError } from '../lib/api'

export function Spinner({ className = '' }: { className?: string }) {
  return <LoaderCircle className={`size-5 animate-spin text-muted-foreground ${className}`} aria-hidden />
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
        <CircleAlert className="size-5 text-[var(--seal)]" aria-hidden />
      </div>
      <p className="text-[15px] leading-relaxed">{error.message}</p>
      {onRetry && (
        <button type="button" className="btn btn-secondary mx-auto mt-5" onClick={onRetry}>
          <RotateCw className="size-4" aria-hidden /> 重试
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

export function UploadBar({ name, progress }: { name: string; progress: number }) {
  return (
    <div className="fixed inset-x-3 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-40 mx-auto max-w-md rounded-lg border border-border bg-card p-3 shadow-lg md:bottom-6">
      <div className="flex items-baseline gap-2 text-sm">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="text-xs text-muted-foreground tabular">{Math.round(progress * 100)}%</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border">
        <div className="h-full rounded-full bg-seal transition-[width]" style={{ width: `${Math.max(3, progress * 100)}%` }} />
      </div>
    </div>
  )
}

export function RowsSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <ul className="px-1">
      {Array.from({ length: rows }, (_, index) => (
        <li key={index} className="flex items-center gap-3 px-2 py-3">
          <div className="skeleton size-8 rounded-md" />
          <div className="skeleton h-3.5 w-2/5 rounded" />
          <div className="skeleton ml-auto h-3 w-16 rounded" />
        </li>
      ))}
    </ul>
  )
}

export function TilesSkeleton({ tiles = 12 }: { tiles?: number }) {
  return (
    <div className="grid grid-cols-3 gap-[3px] px-2 pt-2">
      {Array.from({ length: tiles }, (_, index) => (
        <div key={index} className="skeleton aspect-square rounded-[3px]" />
      ))}
    </div>
  )
}
