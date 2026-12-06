import { useCallback, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ChevronRight,
  Download,
  FolderPlus,
  Home,
  MoreHorizontal,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type { MediaItem } from '@media-shelf/adapter-core'

import { ConfirmDialog, Dialog, PromptDialog } from '../components/dialog'
import { EmptyState, ErrorBox, LoadingBlock, Sentinel, Spinner } from '../components/feedback'
import { FileIcon } from '../components/media'
import { FilePreview } from '../components/file-preview'
import { mkdir, remove, rename, upload } from '../lib/api'
import { formatBytes } from '../lib/format'
import { useListing } from '../lib/use-listing'
import { useSource } from '../lib/source'
import { useToast } from '../lib/toast'

function decodePath(splat: string | undefined): string {
  if (!splat) return '/'
  return '/' + splat.split('/').filter(Boolean).map(decodeURIComponent).join('/')
}

function encodePath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/')
}

export function FilesView() {
  const params = useParams()
  const navigate = useNavigate()
  const path = decodePath(params['*'])
  const { sourceId, source } = useSource()
  const toast = useToast()
  const caps = source?.capabilities
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const listing = useListing(sourceId, { parentId: path, sortBy: 'name', sortOrder: 'asc', limit: 200 })
  const scrollRef = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState<number | null>(null)
  const [preview, setPreview] = useState<MediaItem | null>(null)
  const [menu, setMenu] = useState<MediaItem | null>(null)
  const [renaming, setRenaming] = useState<MediaItem | null>(null)
  const [deleting, setDeleting] = useState<MediaItem | null>(null)
  const [newFolder, setNewFolder] = useState(false)
  const [dragging, setDragging] = useState(false)

  const items = useMemo(() => {
    const base = query.trim()
      ? listing.items.filter((item) => item.name.toLowerCase().includes(query.trim().toLowerCase()))
      : listing.items
    return [...base].sort((a, b) => {
      if (a.kind === 'folder' && b.kind !== 'folder') return -1
      if (b.kind === 'folder' && a.kind !== 'folder') return 1
      return a.name.localeCompare(b.name, 'zh')
    })
  }, [listing.items, query])

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 58,
    overscan: 12,
  })

  const crumbs = useMemo(() => {
    let acc = ''
    return path.split('/').filter(Boolean).map((part) => {
      acc += '/' + part
      return { label: part, to: `/files/${encodePath(acc)}` }
    })
  }, [path])

  const doUpload = useCallback(
    async (files: FileList | File[]) => {
      for (const file of Array.from(files)) {
        setUploading((n) => (n ?? 0) + 1)
        try {
          await upload(sourceId, path === '/' ? null : path, file)
          toast(`已上传 ${file.name}`)
        } catch (err) {
          toast((err as Error).message, 'error')
        } finally {
          setUploading((n) => Math.max((n ?? 1) - 1, 0))
        }
      }
      listing.retry()
    },
    [listing, path, sourceId, toast],
  )

  if (!sourceId) return <LoadingBlock label="正在连接来源" />
  if (listing.error && !listing.items.length) return <ErrorBox error={listing.error} onRetry={listing.retry} />

  return (
    <div
      className="relative flex h-[calc(100dvh-3.5rem)] flex-col md:h-[calc(100dvh-4rem)]"
      onDragOver={(event) => {
        if (!caps?.write) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        if (!caps?.write) return
        event.preventDefault()
        setDragging(false)
        if (event.dataTransfer.files.length) void doUpload(event.dataTransfer.files)
      }}
    >
      <div className="flex flex-nowrap items-center gap-1.5 border-b border-border px-2 py-2 md:px-6">
        <nav aria-label="路径" className="flex min-w-0 flex-1 items-center gap-0.5 text-sm">
          <Link to="/files" className="icon-btn size-9" aria-label="根目录">
            <Home className="size-4" />
          </Link>
          {crumbs.map((crumb) => (
            <span key={crumb.to} className="flex min-w-0 items-center gap-0.5">
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <Link to={crumb.to} className="max-w-[9rem] truncate rounded px-1 hover:bg-accent md:max-w-none">
                {crumb.label}
              </Link>
            </span>
          ))}
        </nav>
        <div className="flex items-center gap-1">
          {caps?.search && (
            <label className="flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border px-2">
              <Search className="size-4 text-muted-foreground" aria-hidden />
              <input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  if (!searching) setSearching(true)
                }}
                placeholder="搜索"
                className="w-20 min-w-0 bg-transparent text-sm outline-none md:w-40"
                aria-label="搜索当前列表"
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} aria-label="清空搜索">
                  <X className="size-3.5 text-muted-foreground" />
                </button>
              )}
            </label>
          )}
          {caps?.write && (
            <>
              <button type="button" className="icon-btn size-9" onClick={() => fileInput.current?.click()} aria-label="上传">
                {uploading ? <Spinner /> : <Upload className="size-[18px]" />}
              </button>
              <button type="button" className="icon-btn size-9" onClick={() => setNewFolder(true)} aria-label="新建文件夹">
                <FolderPlus className="size-[18px]" />
              </button>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                onChange={(event) => {
                  if (event.target.files?.length) void doUpload(event.target.files)
                  event.target.value = ''
                }}
              />
            </>
          )}
        </div>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-1 py-1 md:px-4">
        {listing.loading && !items.length && <LoadingBlock />}
        {!listing.loading && !items.length && (
          <EmptyState
            icon={<FileIcon item={{ kind: 'folder' } as MediaItem} className="size-8" />}
            title={query ? '这个文件夹里没有匹配的' : '这个文件夹是空的'}
            hint={
              query
                ? '换个字试试，或者清空搜索。'
                : caps?.write
                  ? '把文件拖进来，或者点右上角的上传。'
                  : '来源里还没有文件。'
            }
          />
        )}
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((virtual) => {
            const item = items[virtual.index]
            if (!item) return null
            return (
              <div
                key={`${item.sourceId}:${item.id}`}
                style={{ transform: `translateY(${virtual.start}px)`, height: 58 }}
                className="absolute inset-x-0 flex items-center gap-1 pr-1"
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-accent"
                  onClick={() => {
                    if (item.kind === 'folder') navigate(`/files/${encodePath(item.path)}`)
                    else setPreview(item)
                  }}
                >
                  <span className="text-muted-foreground">
                    <FileIcon item={item} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px]">{item.name}</span>
                    {item.kind !== 'folder' && (
                      <span className="text-xs text-muted-foreground tabular">{formatBytes(item.bytes)}</span>
                    )}
                  </span>
                </button>
                {item.downloadUrl && (
                  <a className="icon-btn size-9" href={item.downloadUrl} download aria-label={`下载 ${item.name}`}>
                    <Download className="size-4" />
                  </a>
                )}
                {(caps?.write || caps?.browseTree) && (
                  <button type="button" className="icon-btn size-9" onClick={() => setMenu(item)} aria-label="更多操作">
                    <MoreHorizontal className="size-4" />
                  </button>
                )}
              </div>
            )
          })}
        </div>
        <Sentinel onHit={listing.loadMore} enabled={!listing.done && !query} />
      </div>

      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-xl border-2 border-dashed border-[var(--seal)] bg-[var(--seal-soft)] text-sm font-medium">
          放手，传到这里
        </div>
      )}

      {preview && <FilePreview item={preview} sourceId={sourceId} onClose={() => setPreview(null)} />}

      <Dialog open={!!menu} onClose={() => setMenu(null)} title={menu?.name ?? '操作'}>
        <div className="flex flex-col gap-1">
          {menu?.kind === 'folder' && (
            <button
              type="button"
              className="btn btn-ghost justify-start"
              onClick={() => {
                if (menu) navigate(`/files/${encodePath(menu.path)}`)
                setMenu(null)
              }}
            >
              <ChevronRight className="size-4" aria-hidden /> 打开
            </button>
          )}
          {menu?.downloadUrl && (
            <a className="btn btn-ghost justify-start" href={menu.downloadUrl} download>
              <Download className="size-4" aria-hidden /> 下载
            </a>
          )}
          {caps?.write && (
            <button
              type="button"
              className="btn btn-ghost justify-start"
              onClick={() => {
                setRenaming(menu)
                setMenu(null)
              }}
            >
              <Pencil className="size-4" aria-hidden /> 重命名
            </button>
          )}
          {caps?.write && (
            <button
              type="button"
              className="btn btn-ghost justify-start text-[var(--destructive)]"
              onClick={() => {
                setDeleting(menu)
                setMenu(null)
              }}
            >
              <Trash2 className="size-4" aria-hidden /> 删除
            </button>
          )}
        </div>
      </Dialog>

      <PromptDialog
        key={renaming?.id ?? 'none'}
        open={!!renaming}
        title="重命名"
        label="新名字"
        initial={renaming?.name ?? ''}
        onCancel={() => setRenaming(null)}
        onSubmit={async (name) => {
          if (!renaming) return
          try {
            await rename(sourceId, renaming.id, name)
            setRenaming(null)
            listing.retry()
            toast('改好了')
          } catch (err) {
            toast((err as Error).message, 'error')
          }
        }}
      />

      <ConfirmDialog
        open={!!deleting}
        title={`删除「${deleting?.name ?? ''}」？`}
        body={deleting?.kind === 'folder' ? '里面的东西会一起删掉，删了找不回。' : '删了找不回。'}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return
          try {
            await remove(sourceId, deleting.id)
            setDeleting(null)
            listing.retry()
            toast('删掉了')
          } catch (err) {
            toast((err as Error).message, 'error')
          }
        }}
      />

      <PromptDialog
        key={newFolder ? 'new' : 'closed'}
        open={newFolder}
        title="新建文件夹"
        label="名字"
        confirmText="建一个"
        onCancel={() => setNewFolder(false)}
        onSubmit={async (name) => {
          try {
            await mkdir(sourceId, path === '/' ? null : path, name)
            setNewFolder(false)
            listing.retry()
          } catch (err) {
            toast((err as Error).message, 'error')
          }
        }}
      />
      {searching && <span className="sr-only">正在按名字过滤</span>}
    </div>
  )
}
