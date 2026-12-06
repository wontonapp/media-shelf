import { useState } from 'react'
import type { MediaItem } from '@media-shelf/adapter-core'

import {
  AudioLinesLine,
  FileGeneric,
  FileTextLine,
  FileVideoLine,
  FolderLine,
  ImagesLine,
  Play,
} from './icons'

const GRADIENTS = [
  'from-[#54657a] to-[#232b34]',
  'from-[#7a6454] to-[#332920]',
  'from-[#5f6f55] to-[#26301f]',
  'from-[#6b5f7a] to-[#2a2533]',
  'from-[#7a5555] to-[#332020]',
  'from-[#556e70] to-[#1f2b2c]',
]

function gradientFor(seed: string): string {
  let hash = 0
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) % 997
  return GRADIENTS[hash % GRADIENTS.length]!
}

export function FileIcon({ item, className = 'size-6' }: { item: MediaItem; className?: string }) {
  if (item.kind === 'folder') return <FolderLine className={className} aria-hidden />
  if (item.kind === 'audio') return <AudioLinesLine className={className} aria-hidden />
  if (item.kind === 'video') return <FileVideoLine className={className} aria-hidden />
  if (item.kind === 'image') return <ImagesLine className={className} aria-hidden />
  if (item.kind === 'document') return <FileTextLine className={className} aria-hidden />
  return <FileGeneric className={className} aria-hidden />
}

/** Cover image with a painted fallback; failed posters still say what they are. */
export function Thumb({
  item,
  className = '',
  rounded = 'rounded-md',
  title = false,
}: {
  item: MediaItem
  className?: string
  rounded?: string
  title?: boolean
}) {
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const url = item.thumbUrl ?? item.posterUrl
  const showFallback = !url || failed

  return (
    <div className={`relative overflow-hidden bg-muted ${rounded} ${className}`}>
      {!loaded && !showFallback && <div className="skeleton absolute inset-0" />}
      {!showFallback ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          className={`size-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      ) : (
        <div className={`flex size-full flex-col items-center justify-center gap-2 bg-gradient-to-br ${gradientFor(item.id)} p-2 text-center text-white/90`}>
          {item.kind === 'video' ? (
            title ? (
              <>
                <FileVideoLine className="size-7" aria-hidden />
                <span className="line-clamp-3 text-sm font-medium leading-snug">{item.name.replace(/\.[^.]+$/, '')}</span>
              </>
            ) : (
              <Play className="size-5" aria-hidden />
            )
          ) : item.kind === 'audio' ? (
            <AudioLinesLine className="size-7" aria-hidden />
          ) : item.kind === 'image' ? (
            <ImagesLine className="size-7" aria-hidden />
          ) : (
            <FileIcon item={item} className="size-7" />
          )}
        </div>
      )}
      {item.kind === 'video' && !showFallback && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
          <span className="flex size-10 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm">
            <Play className="size-4" aria-hidden />
          </span>
        </span>
      )}
    </div>
  )
}
