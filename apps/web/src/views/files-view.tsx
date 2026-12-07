import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useVirtualizer } from '@tanstack/react-virtual'

import { ConfirmDialog, Dialog, PromptDialog } from '../components/dialog'
import { EmptyState, ErrorBox, RowsSkeleton, Sentinel, UploadBar } from '../components/feedback'
import { FilePreview } from '../components/file-preview'
import {
  ChevronRight,
  Download,
  Grid,
  Home,
  List,
  MoreHorizontal,
  Pencil,
  Search,
  Trash,
  Upload,
  UploadLine,
  FolderPlusLine,
  X,
} from '../components/icons'
import { FileIcon } from '../components/media'
import { list as listItems, mkdir, remove, rename, search as searchItems, upload } from '../lib/api'
import { resolveFolderPath } from '../lib/folders'
import { formatBytes } from '../lib/format'
import { useListing } from '../lib/use-listing'
import { useSource } from '../lib/source'
import { useToast } from '../lib/toast'
import type { MediaItem } from '@media-shelf/adapter-core'

type Layout = 'list' | 'grid'
interface NavState {
  folderId?: string
  trail?: Array<{ id: string; name: string }>
}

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
  const location = useLocation()
  const nav = location.state as NavState | null
  const path = decodePath(params['*'])
  const { sourceId, source } = useSource()
  const toast = useToast()
  const caps = source?.capabilities
  const [query, setQuery] = useState('')
  const [layout, setLayout] = useState<Layout>(() => (localStorage.getItem('shelf.layout') === 'grid' ? 'grid' : 'list'))
  const scrollRef = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<{ name: string; value: number } | null>(null)
  const [preview, setPreview] = useState<MediaItem | null>(null)
  const [menu, setMenu] = useState<MediaItem | null>(null)
  const [renaming, setRenaming] = useState<MediaItem | null>(null)
  const [deleting, setDeleting] = useState<MediaItem | null>(null)
  const [newFolder, setNewFolder] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [folderId, setFolderId] = useState<string | null>(null)
  const [trail, setTrail] = useState<Array<{ id: string; name: string }>>([])
  const [resolving, setResolving] = useState(true)
  const [resolveError, setResolveError] = useState<string | null>(null)
  const [found, setFound] = useState<MediaItem[] | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const folderParam = new URLSearchParams(location.search).get('folder')
  const navId = path === '/' ? null : (nav?.folderId ?? folderParam)
  const folder = navId ?? folderId
  const trailShown = (path !== '/' && nav?.trail) || trail

  const listing = useListing(sourceId, {
    parentId: folder ?? undefined,
    sortBy: 'name',
    sortOrder: 'asc',
    limit: 200,
    enabled: !resolving && !resolveError,
    refresh,
  })

  useEffect(() => {
    if (!sourceId) return
    let alive = true
    setResolving(true)
    setResolveError(null)
    if (path === '/') {
      setFolderId(null)
      setTrail([])
      setResolving(false)
      return
    }
    if (navId) {
      setFolderId(navId)
      setResolving(false)
      if (nav?.trail) setTrail(nav.trail)
    }
    resolveFolderPath({ list: (parentId) => listItems(sourceId, { parentId: parentId ?? undefined, limit: 500 }) }, path)
      .then((chain) => {
        if (!alive) return
        if (chain) setTrail(chain)
        else if (!navId) setResolveError('这个文件夹不在了，回全部文件看看。')
        else return
        setFolderId(chain!.at(-1)!.id)
      })
      .catch((err: Error) => alive && setResolveError(err.message))
      .finally(() => alive && setResolving(false))
    return () => {
      alive = false
    }
  }, [navId, nav?.trail, path, sourceId])

  useEffect(() => {
    const needle = query.trim()
    setSearchError(null)
    if (!caps?.search || needle.length === 0) {
      setFound(null)
      return
    }
    let alive = true
    const timer = window.setTimeout(() => {
      searchItems(sourceId, needle)
        .then((res) => alive && setFound(res.items))
        .catch((err: Error) => alive && setSearchError(err.message))
    }, 250)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [caps?.search, query, sourceId])

  const items = useMemo(() => {
    const base = found ?? listing.items
    return [...base].sort((a, b) => {
      if (a.kind === 'folder' && b.kind !== 'folder') return -1
      if (b.kind === 'folder' && a.kind !== 'folder') return 1
      return a.name.localeCompare(b.name, 'zh')
    })
  }, [found, listing.items])

  const virtualizer = useVirtualizer({
    count: layout === 'list' ? items.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 56,
    overscan: 12,
  })

  const crumbs = useMemo(() => {
    let acc = ''
    return trailShown.map((part, index) => {
      acc += '/' + part.name
      return {
        label: part.name,
        to: `/files/${encodePath(acc)}${part.id ? `?folder=${encodeURIComponent(part.id)}` : ''}`,
        state: { folderId: part.id, trail: trailShown.slice(0, index + 1) } satisfies NavState,
      }
    })
  }, [trailShown])

  const openFolder = (item: MediaItem) => {
    setQuery('')
    navigate(`/files/${encodePath(item.path)}?folder=${encodeURIComponent(item.id)}`, {
      state: { folderId: item.id, trail: [...trailShown, { id: item.id, name: item.name }] } satisfies NavState,
    })
  }

  const setLayoutAndStore = (next: Layout) => {
    localStorage.setItem('shelf.layout', next)
    setLayout(next)
  }

  const doUpload = useCallback(
    async (files: FileList | File[]) => {
      for (const file of Array.from(files)) {
        setProgress({ name: file.name, value: 0 })
        try {
          await upload(sourceId, new URLSearchParams(window.location.search).get('folder') ?? folder, file, (value) => setProgress({ name: file.name, value }))
          toast(`已上传 ${file.name}`)
        } catch (err) {
          toast((err as Error).message, 'error')
        }
      }
      setProgress(null)
      setRefresh((value) => value + 1)
    },
    [folder, sourceId, toast],
  )

  if (!sourceId) return <RowsSkeleton />
  if (resolveError) return <ErrorBox error={new Error(resolveError) as never} onRetry={() => window.location.reload()} />
  if (listing.error && !listing.items.length) return <ErrorBox error={listing.error} onRetry={listing.retry} />

  const row = (item: MediaItem) => (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <FileIcon item={item} className="size-5 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-[15px]">{item.name}</span>
      <span className="hidden w-20 shrink-0 text-right text-xs text-muted-foreground tabular md:block">
        {item.kind === 'folder' ? (item.children === undefined ? '' : `${item.children} 项`) : ''}
      </span>
      <span className="hidden w-28 shrink-0 text-right text-xs text-muted-foreground tabular md:block">
        {new Date(item.updatedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
      </span>
      <span className="hidden w-20 shrink-0 text-right text-xs text-muted-foreground tabular md:block">
        {item.kind === 'folder' ? '—' : formatBytes(item.bytes)}
      </span>
    </div>
  )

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
      <div className="flex flex-col gap-1.5 border-b border-border px-2 py-2 md:flex-row md:items-center md:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <nav aria-label="路径" className="flex min-w-0 flex-1 items-center gap-0.5 text-sm">
            <Link to="/files" className="flex h-9 shrink-0 items-center gap-1 rounded px-1 text-muted-foreground hover:text-foreground">
              <Home className="size-4" />
              <span>全部文件</span>
            </Link>
            {crumbs.map((crumb) => (
              <span key={crumb.to} className="flex min-w-0 items-center gap-0.5">
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <Link to={crumb.to} state={crumb.state} className="max-w-[8rem] truncate rounded px-1 hover:bg-accent md:max-w-none">
                  {crumb.label}
                </Link>
              </span>
            ))}
          </nav>
          <button
            type="button"
            className="icon-btn hidden size-9 md:inline-flex"
            onClick={() => setLayoutAndStore(layout === 'list' ? 'grid' : 'list')}
            aria-label={layout === 'list' ? '换成图标' : '换成列表'}
            title={layout === 'list' ? '图标视图' : '列表视图'}
          >
            {layout === 'list' ? <Grid className="size-4" /> : <List className="size-4" />}
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {caps?.search && (
            <label className="flex h-9 flex-1 items-center gap-1.5 rounded-md border border-border px-2 md:flex-none">
              <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索"
                className="w-full min-w-0 bg-transparent text-sm outline-none md:w-40"
                aria-label="搜索全部文件"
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
              <button
                type="button"
                className="btn h-9 min-h-9 px-3 text-[13px]"
                onClick={() => fileInput.current?.click()}
              >
                <UploadLine className="size-4" aria-hidden /> 上传
              </button>
              <button
                type="button"
                className="btn btn-secondary h-9 min-h-9 px-3 text-[13px]"
                onClick={() => setNewFolder(true)}
              >
                <FolderPlusLine className="size-4" aria-hidden /> 新建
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

      {layout === 'list' && items.length > 0 && (
        <div className="hidden items-center gap-3 border-b border-border px-4 py-1.5 text-[11px] text-muted-foreground md:flex">
          <span className="min-w-0 flex-1">名称</span>
          <span className="w-20 text-right">项目</span>
          <span className="w-28 text-right">修改时间</span>
          <span className="w-20 text-right">大小</span>
          <span className="w-9" />
        </div>
      )}

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-1 py-1 md:px-4">
        {(resolving || listing.loading) && !items.length && <RowsSkeleton />}
        {searchError && <p className="px-3 py-2 text-sm text-[var(--destructive)]">{searchError}</p>}
        {!resolving && !listing.loading && !items.length && (
          <EmptyState
            icon={<Upload className="size-8" />}
            title={query ? '这里没有匹配的' : '这个文件夹是空的'}
            hint={
              found
                ? '换个字试试，或者清空搜索。'
                : caps?.write
                  ? '把文件拖进来，或者点上面的「上传」。'
                  : '来源里还没有文件。'
            }
          />
        )}
        {layout === 'list' ? (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((virtual) => {
              const item = items[virtual.index]
              if (!item) return null
              return (
                <div
                  key={`${item.sourceId}:${item.id}`}
                  style={{ transform: `translateY(${virtual.start}px)`, height: 56 }}
                  className="absolute inset-x-0 flex items-center gap-1 pr-1"
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center rounded-md px-2 py-2 text-left hover:bg-accent"
                    onClick={() => {
                      if (item.kind === 'folder') openFolder(item)
                      else setPreview(item)
                    }}
                  >
                    {row(item)}
                  </button>
                  {item.downloadUrl && (
                    <a className="icon-btn size-9" href={item.downloadUrl} download aria-label={`下载 ${item.name}`}>
                      <Download className="size-4" />
                    </a>
                  )}
                  <button type="button" className="icon-btn size-9" onClick={() => setMenu(item)} aria-label="更多操作">
                    <MoreHorizontal className="size-4" />
                  </button>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-3 px-2 py-2 sm:grid-cols-4 lg:grid-cols-5">
            {items.map((item) => (
              <button
                key={`${item.sourceId}:${item.id}`}
                type="button"
                className="flex flex-col items-center gap-2 rounded-lg p-3 text-center hover:bg-accent"
                onClick={() => {
                  if (item.kind === 'folder') openFolder(item)
                  else setPreview(item)
                }}
              >
                <FileIcon item={item} className="size-8" />
                <span className="line-clamp-2 break-all text-xs leading-snug">{item.name}</span>
              </button>
            ))}
          </div>
        )}
        <Sentinel onHit={listing.loadMore} enabled={!listing.done && !found} />
      </div>

      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-xl border-2 border-dashed border-seal bg-seal-soft text-sm font-medium">
          放手，传到这里
        </div>
      )}

      {progress && <UploadBar name={progress.name} progress={progress.value} />}
      {preview && <FilePreview item={preview} sourceId={sourceId} onClose={() => setPreview(null)} />}

      <Dialog open={!!menu} onClose={() => setMenu(null)} title={menu?.name ?? '操作'}>
        <div className="flex flex-col gap-1">
          {menu?.kind === 'folder' && (
            <button
              type="button"
              className="btn btn-ghost justify-start"
              onClick={() => {
                if (menu) openFolder(menu)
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
              <Trash className="size-4" aria-hidden /> 删除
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
            setRefresh((value) => value + 1)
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
            setRefresh((value) => value + 1)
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
            await mkdir(sourceId, new URLSearchParams(window.location.search).get('folder') ?? folder, name)
            setNewFolder(false)
            setRefresh((value) => value + 1)
          } catch (err) {
            toast((err as Error).message, 'error')
          }
        }}
      />
    </div>
  )
}
