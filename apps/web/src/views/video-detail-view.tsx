import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import Artplayer, { type Option } from 'artplayer'

import { ErrorBox, Spinner } from '../components/feedback'
import { ArrowLeft, Download, Subtitles } from '../components/icons'
import { Thumb } from '../components/media'
import { useListing } from '../lib/use-listing'
import { getItemEncoded } from '../lib/api'
import { formatDuration } from '../lib/format'
import { useSource } from '../lib/source'
import type { MediaItem } from '@media-shelf/adapter-core'

const RESUME_PREFIX = 'shelf.resume.'

export function VideoDetailView() {
  const { id64 } = useParams()
  const { sourceId } = useSource()
  const [item, setItem] = useState<MediaItem | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [resumed, setResumed] = useState(0)
  const holder = useRef<HTMLDivElement>(null)
  const art = useRef<Artplayer | null>(null)

  useEffect(() => {
    if (!sourceId || !id64) return
    let alive = true
    getItemEncoded(sourceId, id64)
      .then((found) => alive && setItem(found))
      .catch((err: Error) => alive && setError(err))
    return () => {
      alive = false
    }
  }, [sourceId, id64])

  useEffect(() => {
    if (!item?.streamUrl || !holder.current) return
    const key = `${RESUME_PREFIX}${item.sourceId}:${item.id}`
    const saved = Number(localStorage.getItem(key) ?? 0)
    const compact = window.matchMedia('(max-width: 640px)').matches
    const first = item.videoMeta?.subtitles?.[0]
    const options: Option = {
      container: holder.current,
      url: item.streamUrl,
      poster: item.posterUrl ?? '',
      autoplay: true,
      playsInline: true,
      muted: false,
      setting: !compact,
      playbackRate: !compact,
      pip: !compact,
      fullscreen: true,
      fullscreenWeb: !compact,
      airplay: !compact,
      miniProgressBar: true,
      theme: '#c8723c',
    }
    if (first) {
      options.subtitle = { url: first.url, type: 'vtt', escape: false, style: { fontSize: compact ? '20px' : '26px' } }
    }
    const player = new Artplayer(options)
    art.current = player
    player.on('ready', () => {
      if (saved > 5 && saved < (player.duration || Infinity) - 8) {
        player.currentTime = saved
        setResumed(saved)
      }
      for (const track of (item.videoMeta?.subtitles ?? []).slice(first ? 1 : 0)) {
        void player.subtitle.init({ url: track.url, type: 'vtt', name: track.label })
      }
    })
    const save = () => {
      const time = player.currentTime ?? 0
      if (time > 3 && time < (player.duration || Infinity) - 8) localStorage.setItem(key, String(time))
      else if (time >= (player.duration || Infinity) - 8) localStorage.removeItem(key)
    }
    player.on('video:timeupdate', save)
    player.on('video:ended', () => localStorage.removeItem(key))
    document.addEventListener('visibilitychange', save)

    return () => {
      save()
      document.removeEventListener('visibilitychange', save)
      player.destroy()
      art.current = null
    }
  }, [item])

  if (error) return <ErrorBox error={error as never} onRetry={() => location.reload()} />

  if (!item) {
    return (
      <div className="flex h-[70dvh] items-center justify-center">
        <Spinner />
      </div>
    )
  }

  const name = item.name.replace(/\.[^.]+$/, '')

  return (
    <div className="-mt-0 min-h-[100dvh] bg-[#15171a] pb-4 text-[#f1f0ee]">
      <div className="mx-auto flex max-w-5xl items-center gap-2 px-2 py-2 md:px-4">
        <Link to="/video" className="icon-btn size-9 text-white/70 hover:bg-white/10 hover:text-white" aria-label="回到影视">
          <ArrowLeft className="size-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-medium">{name}</p>
          <p className="text-xs text-white/45">
            {item.durationSec ? formatDuration(item.durationSec) : '视频'}
            {resumed > 0 ? ` · 上次看到 ${formatDuration(resumed)}` : ''}
          </p>
        </div>
        <a
          className="icon-btn size-9 text-white/70 hover:bg-white/10 hover:text-white"
          href={item.downloadUrl}
          download
          aria-label="下载"
        >
          <Download className="size-5" />
        </a>
      </div>

      <div className="bg-black">
        <div ref={holder} className="mx-auto aspect-video w-full max-w-5xl md:rounded-none" />
      </div>

      <div className="mx-auto max-w-5xl px-3 pt-3">
        {!!item.videoMeta?.subtitles?.length && (
          <div className="flex flex-wrap items-center gap-1.5 pb-2">
            <Subtitles className="size-4 text-white/50" aria-hidden />
            {item.videoMeta.subtitles.map((track) => (
              <button
                key={track.url}
                type="button"
                className="rounded-full border border-white/20 px-3 py-1 text-xs text-white/80 hover:bg-white/10"
                onClick={() => void art.current?.subtitle.switch(track.url, { type: 'vtt', name: track.label })}
              >
                {track.label}
              </button>
            ))}
          </div>
        )}
        <p className="text-xs text-white/40">
          {new Date(item.updatedAt).toLocaleDateString('zh-CN')}
          {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
        </p>
        <NextUp sourceId={sourceId} current={item} />
      </div>
    </div>
  )
}

function NextUp({ sourceId, current }: { sourceId: string; current: MediaItem }) {
  const listing = useListing(sourceId, {
    parentId: current.parentId ?? undefined,
    kinds: ['video'],
    limit: 12,
  })
  const next = listing.items.filter((item) => item.id !== current.id).slice(0, 8)
  if (!next.length) return null
  return (
    <section className="mt-6">
      <h3 className="mb-2 text-sm font-medium text-white/70">接下来</h3>
      <div className="grid grid-cols-3 gap-3 md:grid-cols-4">
        {next.map((item) => (
          <Link key={item.id} to={`/video/${item.id64}`} className="group">
            <Thumb item={item} className="aspect-video w-full" rounded="rounded-md" title />
            <p className="mt-1 truncate text-xs text-white/70">{item.name.replace(/\.[^.]+$/, '')}</p>
          </Link>
        ))}
      </div>
    </section>
  )
}
