import { useEffect, useMemo, useState } from 'react'
import { marked } from 'marked'
import { Download, ExternalLink, X } from 'lucide-react'
import type { MediaItem } from '@media-shelf/adapter-core'

import { textPreview } from '../lib/api'
import { formatBytes } from '../lib/format'
import { Spinner } from './feedback'

export function FilePreview({
  item,
  sourceId,
  onClose,
}: {
  item: MediaItem
  sourceId: string
  onClose: () => void
}) {
  const [text, setText] = useState<{ body: string; truncated: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const textual = item.kind === 'document' || item.mime.startsWith('text/')
  useEffect(() => {
    if (!textual) return
    let alive = true
    textPreview(sourceId, item.id)
      .then((res) => alive && setText({ body: res.text, truncated: res.truncated }))
      .catch((err: Error) => alive && setError(err.message))
    return () => {
      alive = false
    }
  }, [item.id, sourceId, textual])

  const html = useMemo(() => {
    if (!text || !item.name.toLowerCase().endsWith('.md')) return null
    return marked.parse(text.body, { async: false })
  }, [item.name, text])

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-2">
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭预览">
          <X className="size-5" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{item.name}</p>
          <p className="text-xs text-muted-foreground tabular">{formatBytes(item.bytes)}</p>
        </div>
        {item.downloadUrl && (
          <a className="icon-btn" href={item.downloadUrl} download aria-label="下载">
            <Download className="size-5" />
          </a>
        )}
        {item.streamUrl && (
          <a className="icon-btn" href={item.streamUrl} target="_blank" rel="noreferrer" aria-label="新窗口打开">
            <ExternalLink className="size-5" />
          </a>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-auto bg-[var(--muted)]/40">
        {item.kind === 'image' && (
          <div className="grid h-full place-items-center p-3">
            <img src={item.streamUrl} alt={item.name} className="max-h-full max-w-full object-contain" />
          </div>
        )}
        {item.kind === 'video' && (
          <div className="grid h-full place-items-center bg-black">
            <video src={item.streamUrl} controls playsInline autoPlay className="max-h-full w-full" />
          </div>
        )}
        {item.kind === 'audio' && (
          <div className="mx-auto max-w-md p-8">
            {item.posterUrl && <img src={item.posterUrl} alt="" className="mx-auto mb-6 size-56 rounded-xl object-cover" />}
            <audio src={item.streamUrl} controls autoPlay className="w-full" />
          </div>
        )}
        {item.mime === 'application/pdf' && (
          <iframe title={item.name} src={item.streamUrl} className="h-full w-full border-0 bg-white" />
        )}
        {textual && (
          <div className="mx-auto max-w-3xl px-4 py-6">
            {error && <p className="rounded-md bg-card p-4 text-sm text-[var(--destructive)]">{error}</p>}
            {!text && !error && (
              <div className="flex justify-center py-16">
                <Spinner />
              </div>
            )}
            {text &&
              (html ? (
                <article
                  className="prose-shelf text-[15px] leading-7 [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_h1]:mt-6 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-5 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:font-semibold [&_img]:max-w-full [&_li]:ml-5 [&_li]:list-disc [&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:bg-card [&_pre]:p-3 [&_pre]:text-sm [&_code]:text-[0.92em]"
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              ) : (
                <pre className="whitespace-pre-wrap break-words font-mono text-[13px] leading-6">{text.body}</pre>
              ))}
            {text?.truncated && <p className="mt-4 text-xs text-muted-foreground">只显示前 512 KB，完整内容请下载。</p>}
          </div>
        )}
        {!['image', 'video', 'audio', 'document'].includes(item.kind) && item.mime !== 'application/pdf' && (
          <div className="grid place-items-center p-12 text-center text-sm text-muted-foreground">
            <p className="mb-4">这个格式没法直接预览。</p>
            {item.downloadUrl && (
              <a className="btn" href={item.downloadUrl} download>
                <Download className="size-4" aria-hidden /> 下载（{formatBytes(item.bytes)}）
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
