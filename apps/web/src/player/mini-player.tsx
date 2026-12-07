import { useState } from 'react'

import { Pause, Play, SkipBack, SkipForward, X } from '../components/icons'
import { formatDuration } from '../lib/format'
import { useAudio } from './audio'

export function MiniPlayer() {
  const { current, playing, position, duration, toggle, next, previous, seek, queue } = useAudio()
  const [hidden, setHidden] = useState(false)
  const [expanded, setExpanded] = useState(false)
  if (!current || hidden) return null
  const index = queue.findIndex((t) => t.item.id === current.item.id)
  const progress = duration ? (position / duration) * 100 : 0

  return (
    <div className="fixed inset-x-0 bottom-[calc(62px+env(safe-area-inset-bottom,0px))] z-30 px-2 md:inset-x-auto md:bottom-5 md:left-[248px] md:right-5 md:px-0">
      <div className="rise mx-auto flex max-w-3xl items-center gap-3 rounded-xl border border-border bg-card/95 p-2.5 pb-3 shadow-lg backdrop-blur">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setExpanded(true)} aria-label="展开播放器">
        {current.item.posterUrl ? (
          <img src={current.item.posterUrl} alt="" className="size-11 shrink-0 rounded-md object-cover" />
        ) : (
          <div className="size-11 shrink-0 rounded-md bg-muted" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <p className="truncate text-sm font-medium text-seal">
              {current.item.audioMeta?.title ?? current.item.name.replace(/\.[^.]+$/, '')}
            </p>
            <span className="shrink-0 text-xs text-muted-foreground tabular">
              {formatDuration(position)} / {formatDuration(duration)}
            </span>
          </div>
          <p className="truncate text-xs text-muted-foreground">{current.item.audioMeta?.artist ?? '未知艺术家'}</p>
          <div className="relative mt-2 h-3">
            <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-border" />
            <div className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-seal" style={{ width: `${progress}%` }} />
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.5}
              value={position}
              aria-label="播放进度"
              onChange={(event) => seek(Number(event.target.value))}
              className="absolute inset-0 w-full cursor-pointer appearance-none bg-transparent accent-[var(--seal)]"
            />
          </div>
        </div>
        </button>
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
            className="icon-btn size-9 disabled:opacity-40"
            onClick={next}
            aria-label="下一首"
            disabled={index === queue.length - 1}
          >
            <SkipForward className="size-4" />
          </button>
          <button type="button" className="icon-btn size-9" onClick={() => setHidden(true)} aria-label="收起播放器">
            <X className="size-4" />
          </button>
        </div>
      </div>
      {expanded && <PlayerSheet onClose={() => setExpanded(false)} />}
    </div>
  )
}

function PlayerSheet({ onClose }: { onClose: () => void }) {
  const { current, playing, position, duration, toggle, next, previous, seek, queue, play } = useAudio()
  if (!current) return null
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[var(--overlay)] backdrop-blur-sm">
      <div className="mt-auto max-h-[92dvh] overflow-y-auto rounded-t-2xl border border-border bg-card p-5 pb-8 safe-bottom md:mx-auto md:mb-10 md:w-[28rem] md:rounded-2xl">
        <div className="mb-4 flex items-center justify-between">
          <span className="text-xs text-muted-foreground">正在播放</span>
          <button type="button" className="icon-btn size-9" onClick={onClose} aria-label="收起">
            <X className="size-4" />
          </button>
        </div>
        {current.item.posterUrl ? (
          <img src={current.item.posterUrl} alt="" className="mx-auto mb-5 aspect-square w-full max-w-72 rounded-xl object-cover shadow-lg" />
        ) : (
          <div className="mx-auto mb-5 aspect-square w-full max-w-72 rounded-xl bg-muted" />
        )}
        <p className="truncate text-lg font-semibold text-seal">
          {current.item.audioMeta?.title ?? current.item.name.replace(/\.[^.]+$/, '')}
        </p>
        <p className="truncate text-sm text-muted-foreground">{current.item.audioMeta?.artist ?? '未知艺术家'}</p>
        <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground tabular">
          <span>{formatDuration(position)}</span>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.5}
            value={position}
            aria-label="播放进度"
            onChange={(event) => seek(Number(event.target.value))}
            className="h-1 flex-1 accent-[var(--seal)]"
          />
          <span>{formatDuration(duration)}</span>
        </div>
        <div className="mt-4 flex items-center justify-center gap-6">
          <button type="button" className="icon-btn" onClick={previous} aria-label="上一首">
            <SkipBack className="size-5" />
          </button>
          <button
            type="button"
            className="flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground"
            onClick={toggle}
            aria-label={playing ? '暂停' : '播放'}
          >
            {playing ? <Pause className="size-6 fill-current" /> : <Play className="size-6 fill-current pl-1" />}
          </button>
          <button type="button" className="icon-btn" onClick={next} aria-label="下一首">
            <SkipForward className="size-5" />
          </button>
        </div>
        {queue.length > 1 && (
          <ul className="mt-6 space-y-0.5 border-t border-border pt-3">
            {queue.map((track, index) => (
              <li key={`${track.sourceId}:${track.item.id}`}>
                <button
                  type="button"
                  className={`flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm hover:bg-accent ${track.item.id === current.item.id ? 'text-seal' : ''}`}
                  onClick={() => {
                    play(track, queue)
                    onClose()
                  }}
                >
                  <span className="w-4 text-xs text-muted-foreground tabular">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate">{track.item.audioMeta?.title ?? track.item.name}</span>
                  <span className="text-xs text-muted-foreground tabular">{formatDuration(track.item.durationSec)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
