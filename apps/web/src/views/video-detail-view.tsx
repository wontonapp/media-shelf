import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import Artplayer, { type Option } from 'artplayer'
import { ArrowLeft, Captions, RefreshCw } from 'lucide-react'
import type { MediaItem } from '@media-shelf/adapter-core'

import { ErrorBox, Spinner } from '../components/feedback'
import { getItemEncoded } from '../lib/api'
import { formatBytes, formatDuration } from '../lib/format'
import { useSource } from '../lib/source'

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
    const first = item.videoMeta?.subtitles?.[0]
    const options: Option = {
      container: holder.current,
      url: item.streamUrl,
      poster: item.posterUrl ?? '',
      autoplay: true,
      playsInline: true,
      setting: true,
      playbackRate: true,
      aspectRatio: true,
      fullscreen: true,
      fullscreenWeb: true,
      airplay: true,
      pip: true,
      miniProgressBar: true,
      theme: '#c46a2e',
    }
    if (first) {
      options.subtitle = { url: first.url, type: 'vtt', escape: false, style: { fontSize: '26px' } }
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
    const onHide = () => save()
    document.addEventListener('visibilitychange', onHide)

    return () => {
      save()
      document.removeEventListener('visibilitychange', onHide)
      player.destroy()
      art.current = null
    }
  }, [item])

  if (error) return <ErrorBox error={error as never} onRetry={() => location.reload()} />

  if (!item) {
    return (
      <div className="flex h-[60dvh] items-center justify-center">
        <Spinner />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl px-0 pb-24 md:px-6">
      <div className="flex items-center gap-2 px-3 py-2">
        <Link to="/video" className="icon-btn" aria-label="回到影视">
          <ArrowLeft className="size-5" />
        </Link>
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-medium">{item.name.replace(/\.[^.]+$/, '')}</h2>
          <p className="text-xs text-muted-foreground tabular">
            {formatBytes(item.bytes)}
            {item.durationSec ? ` · ${formatDuration(item.durationSec)}` : ''}
          </p>
        </div>
        <a className="icon-btn ml-auto" href={item.downloadUrl} download aria-label="下载原片">
          <RefreshCw className="hidden" />
          <span className="text-xs">下载</span>
        </a>
      </div>

      <div ref={holder} className="aspect-video w-full overflow-hidden bg-black md:rounded-xl" />

      {resumed > 0 && (
        <p className="px-3 pt-2 text-xs text-muted-foreground">已从 {Math.floor(resumed / 60)}:{String(Math.floor(resumed % 60)).padStart(2, '0')} 接着看</p>
      )}

      {!!item.videoMeta?.subtitles?.length && (
        <div className="flex flex-wrap items-center gap-1.5 px-3 pt-3">
          <Captions className="size-4 text-muted-foreground" aria-hidden />
          {item.videoMeta.subtitles.map((track) => (
            <button
              key={track.url}
              type="button"
              className="chip"
              onClick={() => void art.current?.subtitle.switch(track.url, { type: 'vtt', name: track.label })}
            >
              {track.label}
            </button>
          ))}
        </div>
      )}

      <p className="px-3 pt-3 text-xs text-muted-foreground">
        {item.path}
      </p>
    </div>
  )
}
