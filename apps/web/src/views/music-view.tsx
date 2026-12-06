import { useMemo } from 'react'

import { EmptyState, ErrorBox, Sentinel } from '../components/feedback'
import { Music, Pause, Play, Shuffle } from '../components/icons'
import { Thumb } from '../components/media'
import { formatDuration } from '../lib/format'
import { useListing } from '../lib/use-listing'
import { useSource } from '../lib/source'
import { useAudio, type Track } from '../player/audio'

function Equalizer() {
  return (
    <span className="flex h-4 items-end gap-[2px]" aria-hidden>
      {[0, 1, 2].map((bar) => (
        <span
          key={bar}
          className="w-[3px] origin-bottom rounded-sm bg-seal"
          style={{ height: '100%', animation: `eq 900ms ease-in-out ${bar * 140}ms infinite` }}
        />
      ))}
    </span>
  )
}

export function MusicView() {
  const { sourceId, source } = useSource()
  const listing = useListing(sourceId, { kinds: ['audio'], recursive: true, sortBy: 'name', sortOrder: 'asc', limit: 200 })
  const audio = useAudio()

  const tracks = useMemo<Track[]>(
    () => listing.items.map((item) => ({ item, sourceId })),
    [listing.items, sourceId],
  )

  const groups = useMemo(() => {
    const map = new Map<string, typeof listing.items>()
    for (const item of listing.items) {
      const key = item.audioMeta?.album ?? '未知专辑'
      const group = map.get(key)
      if (group) group.push(item)
      else map.set(key, [item])
    }
    return [...map]

  }, [listing])

  if (listing.error && !listing.items.length) return <ErrorBox error={listing.error} onRetry={listing.retry} />

  const currentKey = audio.current ? `${audio.current.sourceId}:${audio.current.item.id}` : ''
  const playAll = () => {
    const first = tracks[0]
    if (first) audio.play(first, tracks)
  }
  const shuffle = () => {
    const shuffled = [...tracks].sort(() => Math.random() - 0.5)
    const first = shuffled[0]
    if (first) audio.play(first, shuffled)
  }

  return (
    <div className="h-[calc(100dvh-3.5rem)] overflow-y-auto px-3 pb-32 pt-3 md:h-[calc(100dvh-4rem)] md:px-6">
      <div className="mx-auto max-w-3xl">
        {listing.items.length > 0 && (
          <div className="mb-4 flex gap-2">
            <button type="button" className="btn" onClick={playAll}>
              <Play className="size-4" aria-hidden /> 全部播放
            </button>
            <button type="button" className="btn btn-secondary" onClick={shuffle}>
              <Shuffle className="size-4" aria-hidden /> 随机播放
            </button>
          </div>
        )}

        {listing.loading && !listing.items.length && (
          <ul className="space-y-1">
            {Array.from({ length: 6 }, (_, index) => (
              <li key={index} className="flex items-center gap-3 py-2.5">
                <div className="skeleton size-14 rounded-md" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-3.5 w-1/3 rounded" />
                  <div className="skeleton h-3 w-1/5 rounded" />
                </div>
              </li>
            ))}
          </ul>
        )}

        {!listing.items.length && !listing.loading && (
          <EmptyState
            icon={<Music className="size-8" />}
            title="还没有音乐"
            hint={
              source?.capabilities.write
                ? '在「文件」里把歌传进来，mp3、m4a、flac 都行，这里就能放。'
                : '这个来源里还没有能播放的音频。'
            }
          />
        )}

        {listing.items.length > 0 && <p className="mb-1 text-xs text-muted-foreground">全部歌曲 · {listing.items.length}{listing.done ? '' : '+'}</p>}
        <div className="space-y-6">
          {groups.map(([album, group]) => (
          <section key={album}>
            <h2 className="mb-1 px-1 text-xs font-medium text-muted-foreground">{album}</h2>
            <ul className="divide-y divide-border">
          {group.map((item) => {
            const key = `${item.sourceId}:${item.id}`
            const active = key === currentKey
            const playing = active && audio.playing
            return (
              <li key={key}>
                <button
                  type="button"
                  className="group flex w-full items-center gap-3 py-2.5 text-left"
                  onClick={() => (active ? audio.toggle() : audio.play({ item, sourceId }, tracks))}
                >
                  <span className="relative">
                    <Thumb item={item} className="size-14" />
                    <span className="absolute inset-0 grid place-items-center rounded-md bg-black/10 text-white drop-shadow group-hover:bg-black/25">
                      {playing ? (
                        <Pause className="size-5 fill-current" aria-hidden />
                      ) : (
                        <Play className="size-5 fill-current pl-0.5" aria-hidden />
                      )}
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`flex items-center gap-2 truncate text-[15px] ${active ? 'font-medium text-seal' : ''}`}>
                      {playing && <Equalizer />}
                      <span className="truncate">{item.audioMeta?.title ?? item.name.replace(/\.[^.]+$/, '')}</span>
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {item.audioMeta?.artist ?? '未知艺术家'}
                      {item.audioMeta?.album ? ` · ${item.audioMeta.album}` : ''}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground tabular">{formatDuration(item.durationSec)}</span>
                </button>
              </li>
            )
          })}
            </ul>
          </section>
          ))}
        </div>
        <Sentinel onHit={listing.loadMore} enabled={!listing.done} />
        {listing.error && listing.items.length > 0 && (
          <p className="py-4 text-center text-sm text-muted-foreground">
            这一页没取到。
            <button type="button" className="ml-1 underline" onClick={listing.retry}>
              重试
            </button>
          </p>
        )}
      </div>
    </div>
  )
}
