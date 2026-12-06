import { useState } from 'react'
import {
  File,
  FileAudio,
  FileText,
  FileVideo,
  Folder,
  Image as ImageIcon,
  Music,
  Package,
  Play,
} from 'lucide-react'
import type { MediaItem } from '@media-shelf/adapter-core'

import { fileKindLabel } from '../lib/format'

export function FileIcon({ item, className = 'size-6' }: { item: MediaItem; className?: string }) {
  const props = { className, 'aria-hidden': true as const }
  if (item.kind === 'folder') return <Folder {...props} />
  if (item.kind === 'image') return <ImageIcon {...props} />
  if (item.kind === 'audio') return <FileAudio {...props} />
  if (item.kind === 'video') return <FileVideo {...props} />
  if (item.mime === 'application/zip') return <Package {...props} />
  if (item.kind === 'document') return <FileText {...props} />
  return <File {...props} />
}

/** Cover image with a quiet placeholder while it loads or fails. */
export function Thumb({
  item,
  className = '',
  sizes,
  rounded = 'rounded-md',
}: {
  item: MediaItem
  className?: string
  sizes?: string
  rounded?: string
}) {
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const url = item.thumbUrl ?? item.posterUrl

  return (
    <div className={`relative overflow-hidden bg-muted ${rounded} ${className}`}>
      {!loaded && !failed && <div className="skeleton absolute inset-0" />}
      {url && !failed ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          sizes={sizes}
          className={`size-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="flex size-full items-center justify-center text-muted-foreground">
          {item.kind === 'audio' ? <Music className="size-6" /> : <FileIcon item={item} className="size-7" />}
        </div>
      )}
      {item.kind === 'video' && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex size-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm">
            <Play className="size-4 fill-current" aria-hidden />
          </span>
        </span>
      )}
      {item.kind === 'audio' && !url ? (
        <span className="absolute bottom-1 right-1 rounded bg-black/55 px-1.5 py-0.5 text-[11px] text-white">
          {fileKindLabel(item.name, item.mime)}
        </span>
      ) : null}
    </div>
  )
}
