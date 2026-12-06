import type { MediaItem, MediaSourceAdapter } from '@media-shelf/adapter-core'

import type { Signer } from './sign.js'

/**
 * Adds everything the browser needs to the wire shape: short-lived URLs and a
 * URL-safe id. Long-lived credentials stay server-side.
 */
export async function decorateItem(adapter: MediaSourceAdapter, item: MediaItem, signer: Signer): Promise<MediaItem> {
  const version = `${item.bytes}-${item.updatedAt}`
  const wire: MediaItem = { ...item, id64: Buffer.from(item.id).toString('base64url') }
  if (item.kind !== 'folder') {
    wire.streamUrl = signer.sign('stream', adapter.id, item.id)
    wire.downloadUrl = signer.sign('download', adapter.id, item.id)
    if (item.kind === 'image' || item.kind === 'video' || item.kind === 'audio') {
      wire.thumbUrl ??= signer.urls.thumb(adapter.id, item.id, 'md', version)
    }
    if (item.kind === 'video' || item.kind === 'audio') {
      wire.posterUrl ??= signer.urls.thumb(adapter.id, item.id, 'lg', version)
    }
    if (item.kind === 'audio' && wire.posterUrl) {
      wire.audioMeta = { ...item.audioMeta, coverUrl: wire.posterUrl }
    }
    if (item.kind === 'video' && adapter.subtitles) {
      const tracks = await adapter.subtitles(item).catch(() => [])
      if (tracks.length) {
        wire.videoMeta = {
          ...item.videoMeta,
          subtitles: tracks.map((t) => ({
            label: t.label,
            lang: t.lang,
            url: signer.sign('sub', adapter.id, item.id, t.id),
          })),
        }
      }
    }
  }
  return wire
}

export async function decoratePage<T extends MediaItem>(
  adapter: MediaSourceAdapter,
  items: T[],
  signer: Signer,
): Promise<T[]> {
  return Promise.all(items.map((item) => decorateItem(adapter, item, signer))) as Promise<T[]>
}
