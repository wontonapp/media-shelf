import { Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import { useState } from 'react'

import { formatDuration } from '../lib/format'
import { useAudio } from './audio'

export function MiniPlayer() {
  const { current, playing, position, duration, toggle, next, previous, seek, queue } = useAudio()
  const [hidden, setHidden] = useState(false)
  if (!current || hidden) return null
  const index = queue.findIndex((t) => t.item.id === current.item.id)
  const progress = duration ? (position / duration) * 100 : 0

  return (
    <div className="fixed inset-x-0 bottom-[calc(56px+env(safe-area-inset-bottom,0px))] z-30 px-2 md:inset-x-auto md:bottom-5 md:left-[248px] md:right-5 md:px-0">
      <div className="rise mx-auto flex max-w-3xl items-center gap-3 rounded-xl border border-border bg-card/95 p-2 shadow-lg backdrop-blur">
        {current.item.posterUrl ? (
          <img src={current.item.posterUrl} alt="" className="size-11 shrink-0 rounded-md object-cover" />
        ) : (
          <div className="size-11 shrink-0 rounded-md bg-muted" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <p className="truncate text-sm font-medium">{current.item.audioMeta?.title ?? current.item.name}</p>
            <span className="shrink-0 text-xs text-muted-foreground tabular">
              {formatDuration(position)} / {formatDuration(duration)}
            </span>
          </div>
          <p className="truncate text-xs text-muted-foreground">{current.item.audioMeta?.artist ?? '未知艺术家'}</p>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.5}
            value={position}
            aria-label="播放进度"
            onChange={(event) => seek(Number(event.target.value))}
            className="mt-1.5 block h-1 w-full accent-[var(--seal)]"
            style={{ background: `linear-gradient(to right, var(--seal) ${progress}%, var(--border) ${progress}%)`, borderRadius: 999 }}
          />
        </div>
        <div className="flex shrink-0 items-center">
          <button type="button" className="icon-btn size-9" onClick={previous} aria-label="上一首">
            <SkipBack className="size-4" />
          </button>
          <button
            type="button"
            className="flex size-10 items-center justify-center rounded-full bg-primary text-primary-foreground"
            onClick={toggle}
            aria-label={playing ? '暂停' : '播放'}
          >
            {playing ? <Pause className="size-4 fill-current" /> : <Play className="size-4 fill-current pl-0.5" />}
          </button>
          <button
            type="button"
            className="icon-btn size-9"
            onClick={next}
            aria-label="下一首"
            disabled={index === queue.length - 1}
          >
            <SkipForward className="size-4" />
          </button>
          <button type="button" className="icon-btn size-8 md:hidden" onClick={() => setHidden(true)} aria-label="收起播放器">
            <X className="size-4" />
          </button>
        </div>
      </div>
    </div>
  )
}
