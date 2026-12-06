import type { MediaItem, PageResult } from '@media-shelf/adapter-core'

export interface FolderPageSource {
  list(parentId: string | null): Promise<PageResult<MediaItem>>
}

export function splitPath(path: string): string[] {
  return path.split('/').filter(Boolean)
}

/**
 * Deep links carry a display path; lulu folders are addressed by UUID though,
 * so the chain is resolved by name before listing.
 */
export async function resolveFolderPath(
  source: FolderPageSource,
  path: string,
): Promise<Array<{ id: string; name: string }> | null> {
  const parts = splitPath(path)
  const trail: Array<{ id: string; name: string }> = []
  let parentId: string | null = null
  for (const part of parts) {
    const page = await source.list(parentId)
    const match = page.items.find((item) => item.kind === 'folder' && item.name === part)
    if (!match) return null
    trail.push({ id: match.id, name: match.name })
    parentId = match.id
  }
  return trail
}
