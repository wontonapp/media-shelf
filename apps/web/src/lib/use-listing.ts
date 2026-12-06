import { useCallback, useEffect, useRef, useState } from 'react'

import type { MediaItem } from '@media-shelf/adapter-core'

import { list, type ApiError } from './api'

export interface ListingParams {
  parentId?: string
  kinds?: Array<'image' | 'video' | 'audio' | 'document' | 'folder' | 'other'>
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
  recursive?: boolean
  limit?: number
  /** Skip fetching until a parent id has been resolved. */
  enabled?: boolean
  /** Bump to reload even when the filters are unchanged. */
  refresh?: number
}

interface ListingState {
  items: MediaItem[]
  loading: boolean
  loadingMore: boolean
  error: ApiError | null
  done: boolean
}

/**
 * Paged listing with dedupe and a sentinel fetcher. `signature` is the full
 * filter tuple; changing it resets the feed.
 */
export function useListing(sourceId: string, params: ListingParams) {
  const signature = JSON.stringify(params)
  const [state, setState] = useState<ListingState>({
    items: [],
    loading: true,
    loadingMore: false,
    error: null,
    done: false,
  })
  const cursor = useRef<string | undefined>(undefined)
  const generation = useRef(0)
  const seen = useRef(new Set<string>())

  const load = useCallback(
    async (more: boolean) => {
      if (!sourceId || params.enabled === false) return
      const gen = generation.current
      setState((s) => ({ ...s, loading: !more, loadingMore: more, error: more ? s.error : null }))
      try {
        const page = await list(sourceId, { ...(JSON.parse(signature) as ListingParams), cursor: more ? cursor.current : undefined })
        if (generation.current !== gen) return
        const fresh = page.items.filter((item) => !seen.current.has(`${item.sourceId}:${item.id}`))
        for (const item of fresh) seen.current.add(`${item.sourceId}:${item.id}`)
        cursor.current = page.nextCursor
        setState((s) => ({
          items: more ? [...s.items, ...fresh] : fresh,
          loading: false,
          loadingMore: false,
          error: null,
          done: !page.nextCursor,
        }))
      } catch (err) {
        if (generation.current !== gen) return
        setState((s) => ({ ...s, loading: false, loadingMore: false, error: err as ApiError }))
      }
    },
    [sourceId, signature, params.enabled],
  )

  useEffect(() => {
    generation.current++
    seen.current.clear()
    cursor.current = undefined
    void load(false)
  }, [load])

  const loadMore = useCallback(() => {
    if (state.loading || state.loadingMore || state.done || state.error) return
    void load(true)
  }, [load, state.loading, state.loadingMore, state.done, state.error])

  const retry = useCallback(() => {
    cursor.current = undefined
    void load(false)
  }, [load])

  return { ...state, loadMore, retry }
}
