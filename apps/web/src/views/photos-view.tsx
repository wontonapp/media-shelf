import { useCallback, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import Lightbox from 'yet-another-react-lightbox'
import Captions from 'yet-another-react-lightbox/plugins/captions'
import Thumbnails from 'yet-another-react-lightbox/plugins/thumbnails'
import VideoPlugin from 'yet-another-react-lightbox/plugins/video'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import { Images } from 'lucide-react'
import type { MediaItem } from '@media-shelf/adapter-core'

import { EmptyState, ErrorBox, LoadingBlock, Sentinel } from '../components/feedback'
import { useListing } from '../lib/use-listing'
import { useSource } from '../lib/source'
import { dayLabel, takenAtOf } from '../lib/format'
import 'yet-another-react-lightbox/styles.css'
import 'yet-another-react-lightbox/plugins/thumbnails.css'
import 'yet-another-react-lightbox/plugins/captions.css'

type Row = { type: 'header'; day: string } | { type: 'photos'; items: MediaItem[]; height: number }

const TARGET = 132
const GAP = 3

function buildRows(items: MediaItem[], width: number): Row[] {
  const byDay = new Map<string, MediaItem[]>()
  for (const item of items) {
    const key = dayLabel(takenAtOf(item))
    const group = byDay.get(key)
    if (group) group.push(item)
    else byDay.set(key, [item])
  }
  const rows: Row[] = []
  for (const [day, group] of byDay) {
    rows.push({ type: 'header', day })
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
      if (ratio * TARGET >= width - GAP * (line.length - 1)) flush()
    }
    flush()
  }
  return rows
}

export function PhotosView() {
  const { sourceId, source } = useSource()
  const listing = useListing(sourceId, {
    kinds: ['image', 'video'],
    sortBy: 'takenAt',
    sortOrder: 'desc',
    recursive: true,
    limit: 200,
  })
  const [width, setWidth] = useState(0)
  const [open, setOpen] = useState<number | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const observer = useRef<ResizeObserver | null>(null)

  const measure = useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect()
    if (!node) return
    observer.current = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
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
    overscan: 5,
  })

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

  if (listing.loading && !listing.items.length) return <LoadingBlock label="正在整理相册" />
  if (listing.error && !listing.items.length) return <ErrorBox error={listing.error} onRetry={listing.retry} />

  const usable = source?.health.ok !== false

  return (
    <div ref={scrollRef} className="h-[calc(100dvh-3.5rem)] overflow-y-auto overscroll-contain md:h-[calc(100dvh-4rem)]">
      <div ref={measure} className="px-2 pt-2 md:px-6">
        {!usable && (
          <p className="mb-2 rounded-md bg-[var(--seal-soft)] px-3 py-2 text-sm">来源没连上，下面是上次看到的内容。</p>
        )}
        {!listing.items.length && !listing.loading && (
          <EmptyState
            icon={<Images className="size-8" />}
            title="这里还没有照片"
            hint="在文件页上传照片，或者把照片放进这个来源的目录，它们会按拍摄时间排在这里。"
          />
        )}
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((virtual) => {
            const row = rows[virtual.index]
            if (!row) return null
            if (row.type === 'header') {
              return (
                <h2
                  key={`h-${row.day}`}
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
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setOpen(index)}
                      style={{ flex: `${(item.width && item.height ? item.width / item.height : 1)} 1 0%` }}
                      className="group relative h-full min-w-0 overflow-hidden rounded-[3px] bg-muted"
                      aria-label={item.name}
                    >
                      <img
                        src={item.thumbUrl ?? ''}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.015]"
                        draggable={false}
                      />
                      {item.kind === 'video' && (
                        <span className="absolute bottom-1 right-1 rounded bg-black/55 px-1.5 text-[11px] text-white">
                          {Math.floor((item.durationSec ?? 0) / 60)}:{String(Math.floor((item.durationSec ?? 0) % 60)).padStart(2, '0')}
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
