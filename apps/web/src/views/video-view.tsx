import { useNavigate } from 'react-router-dom'
import { Film } from 'lucide-react'

import { EmptyState, ErrorBox, LoadingBlock, Sentinel } from '../components/feedback'
import { Thumb } from '../components/media'
import { formatDuration } from '../lib/format'
import { useListing } from '../lib/use-listing'
import { useSource } from '../lib/source'

export function VideoView() {
  const { sourceId } = useSource()
  const navigate = useNavigate()
  const listing = useListing(sourceId, { kinds: ['video'], recursive: true, sortBy: 'updatedAt', sortOrder: 'desc', limit: 60 })

  if (listing.loading && !listing.items.length) return <LoadingBlock label="正在架起海报墙" />
  if (listing.error && !listing.items.length) return <ErrorBox error={listing.error} onRetry={listing.retry} />

  return (
    <div className="h-[calc(100dvh-3.5rem)] overflow-y-auto px-2 pb-24 pt-3 md:h-[calc(100dvh-4rem)] md:px-6">
      {!listing.items.length && !listing.loading && (
        <EmptyState
          icon={<Film className="size-8" />}
          title="还没有影视"
          hint="把视频放进文件里，这里会按更新时间排出海报墙，看到一半会记住位置。"
        />
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {listing.items.map((item) => (
          <button
            key={item.id}
            type="button"
            className="group text-left"
            onClick={() => navigate(`/video/${item.id64}`)}
          >
            <Thumb item={item} className="aspect-[2/3] w-full" rounded="rounded-lg" />
            <p className="mt-1.5 truncate text-sm">{item.name.replace(/\.[^.]+$/, '')}</p>
            <p className="text-xs text-muted-foreground tabular">{formatDuration(item.durationSec)}</p>
          </button>
        ))}
      </div>
      <Sentinel onHit={listing.loadMore} enabled={!listing.done} />
    </div>
  )
}
