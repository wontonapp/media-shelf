import { useMemo } from 'react'
import { Music, Pause, Play } from 'lucide-react'

import { EmptyState, ErrorBox, LoadingBlock, Sentinel } from '../components/feedback'
import { Thumb } from '../components/media'
import { formatDuration } from '../lib/format'
import { useListing } from '../lib/use-listing'
import { useSource } from '../lib/source'
import { useAudio, type Track } from '../player/audio'

export function MusicView() {
  const { sourceId, source } = useSource()
  const listing = useListing(sourceId, { kinds: ['audio'], recursive: true, sortBy: 'name', sortOrder: 'asc', limit: 200 })
  const audio = useAudio()

  const tracks = useMemo<Track[]>(
    () => listing.items.map((item) => ({ item, sourceId })),
    [listing.items, sourceId],
  )

  if (listing.loading && !listing.items.length) return <LoadingBlock label="正在找歌" />
  if (listing.error && !listing.items.length) return <ErrorBox error={listing.error} onRetry={listing.retry} />

  const currentKey = audio.current ? `${audio.current.sourceId}:${audio.current.item.id}` : ''

  return (
    <div className="h-[calc(100dvh-3.5rem)] overflow-y-auto px-2 pb-24 pt-2 md:h-[calc(100dvh-4rem)] md:px-6">
      {!listing.items.length && !listing.loading && (
        <EmptyState
          icon={<Music className="size-8" />}
          title="还没有音乐"
          hint={
            source?.capabilities.write
              ? '在文件页把歌传进来，mp3、m4a、flac 都行。'
              : '这个来源里还没有能播放的音频。'
          }
        />
      )}
      <ul className="divide-y divide-border">
        {listing.items.map((item) => {
          const key = `${item.sourceId}:${item.id}`
          const active = key === currentKey
          const playing = active && audio.playing
          return (
            <li key={key}>
              <button
                type="button"
                className={`flex w-full items-center gap-3 py-2.5 text-left ${active ? 'text-foreground' : ''}`}
                onClick={() => (active ? audio.toggle() : audio.play({ item, sourceId }, tracks))}
              >
                <span className="relative">
                  <Thumb item={item} className="size-12" />
                  <span className="absolute inset-0 grid place-items-center rounded-md bg-black/15 text-white drop-shadow">
                    {playing ? (
                      <Pause className="size-4 fill-current" aria-hidden />
                    ) : (
                      <Play className="size-4 fill-current pl-0.5" aria-hidden />
                    )}
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[15px] ${active ? 'font-medium' : ''}`}>
                    {item.audioMeta?.title ?? item.name.replace(/\.[^.]+$/, '')}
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
  )
}
