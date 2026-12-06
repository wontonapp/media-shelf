import { useCallback, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import Lightbox from 'yet-another-react-lightbox'
import Captions from 'yet-another-react-lightbox/plugins/captions'
import Thumbnails from 'yet-another-react-lightbox/plugins/thumbnails'
import VideoPlugin from 'yet-another-react-lightbox/plugins/video'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import type { MediaItem } from '@media-shelf/adapter-core'

import { EmptyState, ErrorBox, TilesSkeleton, Sentinel, UploadBar } from '../components/feedback'
import { Check, Download, Images, Trash, UploadLine, X } from '../components/icons'
import { dayLabel, takenAtOf } from '../lib/format'
import { remove, upload } from '../lib/api'
import { useListing } from '../lib/use-listing'
import { useSource } from '../lib/source'
import { useToast } from '../lib/toast'
import 'yet-another-react-lightbox/styles.css'
import 'yet-another-react-lightbox/plugins/thumbnails.css'
import 'yet-another-react-lightbox/plugins/captions.css'

type Row = { type: 'header'; day: string; month: string } | { type: 'photos'; items: MediaItem[]; height: number }

const GAP = 3
const MONTHS = ['1 月', '2 月', '3 月', '4 月', '5 月', '6 月', '7 月', '8 月', '9 月', '10 月', '11 月', '12 月']

function buildRows(items: MediaItem[], width: number): Row[] {
  const target = width < 520 ? 104 : 132
  const byDay = new Map<string, MediaItem[]>()
  for (const item of items) {
    const key = dayLabel(takenAtOf(item))
    const group = byDay.get(key)
    if (group) group.push(item)
    else byDay.set(key, [item])
  }
  const rows: Row[] = []
  for (const [day, group] of byDay) {
    const at = takenAtOf(group[0]!)
    rows.push({ type: 'header', day, month: `${new Date(at).getFullYear()}-${new Date(at).getMonth()}` })
    let line: MediaItem[] = []
    let ratio = 0
    const flush = () => {
      if (!line.length) return
      const available = width - GAP * (line.length - 1)
      rows.push({ type: 'photos', items: line, height: available / ratio })
      line = []
      ratio = 0
    }
    for (const item of group) {
      const aspect = item.width && item.height ? item.width / item.height : 1
      line.push(item)
      ratio += aspect
      if (ratio * target >= width - GAP * (line.length - 1)) flush()
    }
    flush()
  }
  return rows
}

export function PhotosView() {
  const { sourceId, source } = useSource()
  const toast = useToast()
  const listing = useListing(sourceId, {
    kinds: ['image', 'video'],
    sortBy: 'takenAt',
    sortOrder: 'desc',
    recursive: true,
    limit: 200,
  })
  const [width, setWidth] = useState(0)
  const [open, setOpen] = useState<number | null>(null)
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [progress, setProgress] = useState<{ name: string; value: number } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const measure = useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect()
    if (!node) return
    observer.current = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width))
    observer.current.observe(node)
    setWidth(node.clientWidth)
  }, [])

  const rows = useMemo(() => buildRows(listing.items, width || 390), [listing.items, width])
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => {
      const row = rows[index]
      return row?.type === 'header' ? 46 : (row?.height ?? 200) + GAP
    },
    overscan: 6,
  })

  const rail = useMemo(() => {
    const marks: Array<{ row: number; label: string }> = []
    rows.forEach((row, index) => {
      if (row.type !== 'header') return
      const [year, month] = row.month.split('-')
      if (marks.at(-1)?.label === `${year}-${month}`) return
      if (!marks.length || Number(month) === 0 || year !== marks.at(-1)!.label.split('-')[0]) {
        marks.push({ row: index, label: month === '0' ? year! : MONTHS[Number(month)]! })
      }
    })
    return marks
  }, [rows])

  const slides = useMemo(
    () =>
      listing.items.map((item) =>
        item.kind === 'video'
          ? {
              type: 'video' as const,
              width: item.width,
              height: item.height,
              title: item.name,
              sources: [{ src: item.streamUrl ?? '', type: item.mime }],
            }
          : { src: item.streamUrl ?? '', width: item.width, height: item.height, title: item.name },
      ),
    [listing.items],
  )

  const togglePick = (item: MediaItem) => {
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(item.id)) next.delete(item.id)
      else next.add(item.id)
      return next
    })
  }

  const doUpload = async (files: FileList) => {
    for (const file of Array.from(files)) {
      setProgress({ name: file.name, value: 0 })
      try {
        await upload(sourceId, null, file, (value) => setProgress({ name: file.name, value }))
        toast(`已上传 ${file.name}`)
      } catch (err) {
        toast((err as Error).message, 'error')
      }
    }
    setProgress(null)
    listing.retry()
  }

  if (listing.error && !listing.items.length) return <ErrorBox error={listing.error} onRetry={listing.retry} />

  const pickedItems = listing.items.filter((item) => picked.has(item.id))

  return (
    <div ref={scrollRef} className="relative h-[calc(100dvh-3.5rem)] overflow-y-auto overscroll-contain md:h-[calc(100dvh-4rem)]">
      <div ref={measure} className="px-2 pt-2 md:px-6">
        <div className="mb-2 flex items-center gap-2 pb-0.5">
          <button
            type="button"
            className="btn h-9 min-h-9 px-3 text-[13px]"
            onClick={() => fileInput.current?.click()}
            disabled={!source?.capabilities.write}
          >
            <UploadLine className="size-4" aria-hidden /> 上传
          </button>
          <button
            type="button"
            className="btn btn-secondary h-9 min-h-9 px-3 text-[13px]"
            aria-pressed={selecting}
            onClick={() => {
              setSelecting((value) => !value)
              setPicked(new Set())
            }}
          >
            {selecting ? <X className="size-4" /> : <Check className="size-4" />}
            {selecting ? '退出多选' : '多选'}
          </button>
          <span className="ml-auto text-xs text-muted-foreground tabular">
            {listing.items.length ? `${listing.items.length}${listing.done ? '' : '+'} 张` : ''}
          </span>
          <input
            ref={fileInput}
            type="file"
            accept="image/*,video/*"
            multiple
            hidden
            onChange={(event) => {
              if (event.target.files?.length) void doUpload(event.target.files)
              event.target.value = ''
            }}
          />
        </div>

        {listing.loading && !listing.items.length && <TilesSkeleton />}
        {!listing.items.length && !listing.loading && (
          <EmptyState
            icon={<Images className="size-8" />}
            title="这里还没有照片"
            hint="点上面的「上传」，或者把照片放进这个来源的目录，它们会按拍摄时间排在这里。"
          />
        )}

        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((virtual) => {
            const row = rows[virtual.index]
            if (!row) return null
            if (row.type === 'header') {
              return (
                <h2
                  key={`h-${row.day}-${virtual.index}`}
                  style={{ transform: `translateY(${virtual.start}px)` }}
                  className="absolute inset-x-0 flex h-[46px] flex-col justify-end pb-2 text-[13px] font-semibold text-muted-foreground"
                >
                  {row.day}
                </h2>
              )
            }
            return (
              <div
                key={`r-${virtual.index}`}
                style={{ transform: `translateY(${virtual.start}px)`, height: row.height + GAP }}
                className="absolute inset-x-0 flex gap-[3px]"
              >
                {row.items.map((item) => {
                  const index = listing.items.indexOf(item)
                  const active = picked.has(item.id)
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (selecting) togglePick(item)
                        else setOpen(index)
                      }}
                      style={{ flex: `${item.width && item.height ? item.width / item.height : 1} 1 0%` }}
                      className="group relative h-full min-w-0 overflow-hidden rounded-[3px] bg-muted"
                      aria-label={item.name}
                      aria-pressed={selecting ? active : undefined}
                    >
                      <img
                        src={item.thumbUrl ?? ''}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className={`size-full object-cover transition-[transform,filter] duration-200 group-hover:scale-[1.015] ${active ? 'brightness-75' : ''}`}
                        draggable={false}
                      />
                      {item.kind === 'video' && (
                        <span className="absolute bottom-1 right-1 rounded bg-black/55 px-1.5 text-[11px] text-white tabular">
                          {Math.floor((item.durationSec ?? 0) / 60)}:{String(Math.floor((item.durationSec ?? 0) % 60)).padStart(2, '0')}
                        </span>
                      )}
                      {selecting && (
                        <span
                          className={`absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full border ${
                            active ? 'border-seal bg-seal text-[var(--seal-foreground)]' : 'border-white/80 bg-black/25 text-transparent'
                          }`}
                        >
                          <Check className="size-3.5" />
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
        {listing.error && listing.items.length > 0 && (
          <div className="py-4 text-center text-sm text-muted-foreground">
            这一页没取到。
            <button type="button" className="ml-1 underline" onClick={listing.retry}>
              重试
            </button>
          </div>
        )}
        <Sentinel onHit={listing.loadMore} enabled={!listing.done} />
      </div>

      {rail.length > 2 && !selecting && (
        <div className="pointer-events-none fixed right-1 top-1/2 z-20 hidden -translate-y-1/2 flex-col gap-1 md:flex">
          {rail.slice(0, 14).map((mark) => (
            <button
              key={mark.row}
              type="button"
              className="pointer-events-auto rounded-full bg-foreground/10 px-1.5 py-0.5 text-[10px] text-muted-foreground backdrop-blur hover:text-seal"
              onClick={() => virtualizer.scrollToIndex(mark.row, { align: 'start' })}
            >
              {mark.label}
            </button>
          ))}
        </div>
      )}

      {selecting && (
        <div className="fixed inset-x-0 bottom-[calc(56px+env(safe-area-inset-bottom,0px))] z-30 flex items-center gap-2 border-t border-border bg-card/95 px-3 py-2 backdrop-blur md:bottom-0">
          <span className="flex-1 text-sm">已选 {picked.size} 张</span>
          <button
            type="button"
            className="btn btn-secondary h-9 min-h-9 px-3 text-[13px]"
            disabled={!picked.size}
            onClick={() => pickedItems.forEach((item) => item.downloadUrl && window.open(item.downloadUrl, '_blank'))}
          >
            <Download className="size-4" aria-hidden /> 下载
          </button>
          {source?.capabilities.write && (
            <button
              type="button"
              className="btn h-9 min-h-9 px-3 text-[13px]"
              disabled={!picked.size}
              onClick={async () => {
                let failed = 0
                for (const item of pickedItems) await remove(sourceId, item.id).catch(() => (failed += 1))
                setPicked(new Set())
                setSelecting(false)
                listing.retry()
                toast(failed ? `有 ${failed} 张没删掉` : '删掉了', failed ? 'error' : 'ok')
              }}
            >
              <Trash className="size-4" aria-hidden /> 删除
            </button>
          )}
        </div>
      )}

      {progress && <UploadBar name={progress.name} progress={progress.value} />}

      <Lightbox
        open={open !== null}
        close={() => setOpen(null)}
        index={open ?? 0}
        slides={slides}
        plugins={[Zoom, VideoPlugin, Thumbnails, Captions]}
        captions={{ showToggle: false, descriptionMaxLines: 1 }}
        zoom={{ maxZoomPixelRatio: 3, scrollToZoom: true }}
        thumbnails={{ width: 64, height: 64, gap: 6 }}
        carousel={{ finite: true }}
        animation={{ swipe: 260 }}
        on={{
          view: ({ index }) => {
            if (index > listing.items.length - 30) listing.loadMore()
          },
        }}
      />
    </div>
  )
}
