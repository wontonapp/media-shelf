import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { MediaItem } from '@media-shelf/adapter-core'

export interface Track {
  item: MediaItem
  sourceId: string
}

interface AudioValue {
  current: Track | null
  queue: Track[]
  playing: boolean
  position: number
  duration: number
  play: (track: Track, queue?: Track[]) => void
  toggle: () => void
  next: () => void
  previous: () => void
  seek: (seconds: number) => void
}

const AudioContext = createContext<AudioValue | null>(null)

const trackKey = (track: Track) => `${track.sourceId}:${track.item.id}`

export function AudioProvider({ children }: { children: ReactNode }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [current, setCurrent] = useState<Track | null>(null)
  const [queue, setQueue] = useState<Track[]>([])
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)

  const play = useCallback((track: Track, nextQueue: Track[] = []) => {
    setCurrent((prev) => (prev && trackKey(prev) === trackKey(track) ? prev : track))
    setQueue((prev) => {
      const base = nextQueue.length ? nextQueue : prev
      const without = base.filter((t) => trackKey(t) !== trackKey(track))
      return [track, ...without]
    })
  }, [])

  const toggle = useCallback(() => {
    const el = audio.current
    if (!el || !current) return
    if (el.paused) void el.play().catch(() => setPlaying(false))
    else el.pause()
  }, [current])

  const step = useCallback(
    (offset: number) => {
      if (!current) return
      const index = queue.findIndex((t) => trackKey(t) === trackKey(current))
      const target = queue[index + offset]
      if (target) play(target)
    },
    [current, queue, play],
  )

  const next = useCallback(() => step(1), [step])
  const previous = useCallback(() => {
    if (audio.current && audio.current.currentTime > 4) {
      audio.current.currentTime = 0
      return
    }
    step(-1)
  }, [step])

  const seek = useCallback((seconds: number) => {
    if (audio.current) audio.current.currentTime = seconds
  }, [])

  useEffect(() => {
    const el = audio.current
    if (!el || !current) return
    if (el.src !== new URL(current.item.streamUrl ?? '', location.href).href) {
      el.src = current.item.streamUrl ?? ''
      setPosition(0)
    }
    void el.play().catch(() => setPlaying(false))
  }, [current])

  useEffect(() => {
    if (!('mediaSession' in navigator) || !current) return
    const meta = current.item.audioMeta
    navigator.mediaSession.metadata = new MediaMetadata({
      title: meta?.title ?? current.item.name,
      artist: meta?.artist ?? '架子',
      album: meta?.album ?? '',
      artwork: current.item.posterUrl ? [{ src: current.item.posterUrl, sizes: '512x512' }] : [],
    })
    navigator.mediaSession.setActionHandler('play', () => void audio.current?.play())
    navigator.mediaSession.setActionHandler('pause', () => audio.current?.pause())
    navigator.mediaSession.setActionHandler('nexttrack', next)
    navigator.mediaSession.setActionHandler('previoustrack', previous)
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (details.seekTime !== undefined) seek(details.seekTime)
    })
    return () => {
      navigator.mediaSession.metadata = null
      navigator.mediaSession.setActionHandler('play', null)
      navigator.mediaSession.setActionHandler('pause', null)
      navigator.mediaSession.setActionHandler('nexttrack', null)
      navigator.mediaSession.setActionHandler('previoustrack', null)
      navigator.mediaSession.setActionHandler('seekto', null)
    }
  }, [current, next, previous, seek])

  const value = useMemo<AudioValue>(
    () => ({ current, queue, playing, position, duration, play, toggle, next, previous, seek }),
    [current, queue, playing, position, duration, play, toggle, next, previous, seek],
  )

  return (
    <AudioContext.Provider value={value}>
      {children}
      <audio
        ref={audio}
        preload="metadata"
        playsInline
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration || 0)}
        onEnded={() => {
          const index = current ? queue.findIndex((t) => trackKey(t) === trackKey(current)) : -1
          if (index >= 0 && index < queue.length - 1) next()
          else setPlaying(false)
        }}
      />
    </AudioContext.Provider>
  )
}

export function useAudio(): AudioValue {
  const value = useContext(AudioContext)
  if (!value) throw new Error('useAudio outside AudioProvider')
  return value
}
