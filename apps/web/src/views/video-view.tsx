import { useNavigate } from 'react-router-dom'

import { EmptyState, ErrorBox, LoadingBlock, Sentinel } from '../components/feedback'
import { Film } from '../components/icons'
import { Thumb } from '../components/media'
import { formatDuration } from '../lib/format'
import { useListing } from '../lib/use-listing'
import { useSource } from '../lib/source'

export function VideoView() {
  const { sourceId, source } = useSource()
  const navigate = useNavigate()
  const listing = useListing(sourceId, { kinds: ['video'], recursive: true, sortBy: 'updatedAt', sortOrder: 'desc', limit: 60 })

  if (listing.loading && !listing.items.length) return <LoadingBlock label="正在架起海报墙" />
  if (listing.error && !listing.items.length) return <ErrorBox error={listing.error} onRetry={listing.retry} />

  return (
    <div className="h-[calc(100dvh-3.5rem)] overflow-y-auto px-3 pb-24 pt-3 md:h-[calc(100dvh-4rem)] md:px-6">
      {!listing.items.length && !listing.loading && (
        <EmptyState
          icon={<Film className="size-8" />}
          title="这里还没有片"
          hint={
            source?.capabilities.write
              ? '在「文件」里放进视频，这里会排成海报墙，看一半会替你记住位置。'
              : '这个来源里还没有视频。'
          }
        />
      )}
      {listing.items.length > 0 && <p className="mb-3 text-xs text-muted-foreground">最近更新</p>}
      <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {listing.items.map((item) => (
          <button
            key={item.id}
            type="button"
            className="group text-left"
            onClick={() => navigate(`/video/${item.id64}`)}
          >
            <div className="relative">
              <Thumb item={item} className="aspect-[2/3] w-full" rounded="rounded-lg" title />
              {item.durationSec ? (
                <span className="absolute bottom-1.5 right-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[11px] text-white tabular">
                  {formatDuration(item.durationSec)}
                </span>
              ) : null}
            </div>
            <p className="mt-2 truncate text-sm">{item.name.replace(/\.[^.]+$/, '')}</p>
            <p className="text-xs text-muted-foreground">{new Date(item.updatedAt).toLocaleDateString('zh-CN')}</p>
          </button>
        ))}
      </div>
      <Sentinel onHit={listing.loadMore} enabled={!listing.done} />
    </div>
  )
}
