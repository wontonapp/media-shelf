import { describe, expect, it } from 'vitest'

import type { MediaItem } from '@media-shelf/adapter-core'

import { resolveFolderPath } from '../src/lib/folders'

function item(id: string, name: string, kind: MediaItem['kind']): MediaItem {
  return {
    id,
    sourceId: 'x',
    parentId: null,
    path: `/${name}`,
    name,
    kind,
    mime: kind === 'folder' ? 'inode/directory' : 'text/plain',
    bytes: 0,
    createdAt: 0,
    updatedAt: 0,
  }
}

const tree: Record<string, MediaItem[]> = {
  '/': [item('uuid-a', '相册', 'folder'), item('uuid-x', 'note.txt', 'document')],
  'uuid-a': [item('uuid-b', '旅行', 'folder')],
  'uuid-b': [item('uuid-c', '海边.jpg', 'image')],
}

const source = { list: async (parentId: string | null) => ({ items: tree[parentId ?? '/'] ?? [] }) }

describe('resolveFolderPath', () => {
  it('walks a display path into folder ids', async () => {
    expect(await resolveFolderPath(source, '/相册/旅行')).toEqual([
      { id: 'uuid-a', name: '相册' },
      { id: 'uuid-b', name: '旅行' },
    ])
  })

  it('handles the root', async () => {
    expect(await resolveFolderPath(source, '/')).toEqual([])
  })

  it('returns null when a segment is missing or not a folder', async () => {
    expect(await resolveFolderPath(source, '/相册/没有')).toBeNull()
    expect(await resolveFolderPath(source, '/note.txt')).toBeNull()
  })
})
