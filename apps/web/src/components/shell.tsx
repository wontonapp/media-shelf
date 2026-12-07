import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'

import { ApiError, logout } from '../lib/api'
import { useShellTheme } from '../lib/theme'
import { useSource } from '../lib/source'
import { useZing } from '../lib/zing'
import { MiniPlayer } from '../player/mini-player'
import { Dialog } from './dialog'
import { ErrorBox, LoadingBlock } from './feedback'
import { FolderOpen, HardDrive, Images, LogOut, Music, Film, X } from './icons'
import { ThemeMenu } from './theme-menu'

const TABS = [
  { to: '/photos', label: '相册', icon: Images },
  { to: '/files', label: '文件', icon: FolderOpen },
  { to: '/music', label: '音乐', icon: Music },
  { to: '/video', label: '影视', icon: Film },
]

const TITLES: Record<string, string> = {
  '/photos': '相册',
  '/files': '文件',
  '/music': '音乐',
  '/video': '影视',
}

export function Shell() {
  const { pathname } = useLocation()
  const onShellTheme = useShellTheme()
  useZing(onShellTheme)
  const { config, source, sources, select, unauthorized, loading, error, reload } = useSource()
  const [picker, setPicker] = useState(false)

  const detail = /^\/video\/[^/]+$/.test(pathname)
  const title = TITLES[Object.keys(TITLES).find((p) => pathname.startsWith(p)) ?? '/photos'] ?? '架子'

  return (
    <div className={`min-h-full ${detail ? '' : 'md:pl-[232px]'}`}>
      {!detail && (
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-[232px] flex-col border-r border-border bg-sidebar px-3 py-5 md:flex">
        <NavLink to="/photos" className="flex items-center gap-2.5 px-3 pb-6">
          <img src="/icon.svg" alt="" className="size-7 rounded-md" />
          <span className="text-lg font-semibold tracking-tight">架子</span>
        </NavLink>
        <nav className="flex flex-col gap-1">
          {TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={({ isActive }) =>
                `relative flex min-h-11 items-center gap-3 rounded-md px-3 text-sm transition-colors ${
                  isActive ? 'nav-active' : 'text-sidebar-muted hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
                }`
              }
            >
              <tab.icon className="size-5" aria-hidden /> {tab.label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto border-t border-sidebar-border pt-3">
          <p className="px-3 pb-1.5 text-xs text-sidebar-muted">来源</p>
          <div className="flex flex-col">
            {sources.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => select(item.id)}
                aria-pressed={item.id === source?.id}
                className={`flex min-h-9 items-center gap-2 rounded-md px-3 text-left text-sm ${
                  item.id === source?.id ? 'bg-sidebar-accent font-medium' : 'text-sidebar-muted hover:bg-sidebar-accent/60'
                }`}
              >
                <span
                  className={`size-1.5 shrink-0 rounded-full ${item.health.ok ? 'bg-[var(--ok)]' : 'bg-[var(--destructive)]'}`}
                  aria-hidden
                />
                <span className="truncate">{item.label}</span>
              </button>
            ))}
          </div>
          {config?.authMode === 'token' && (
            <button
              type="button"
              className="mt-1 flex min-h-9 w-full items-center gap-2 rounded-md px-3 text-sm text-sidebar-muted hover:bg-sidebar-accent/60"
              onClick={() => void logout().then(() => location.reload())}
            >
              <LogOut className="size-4" aria-hidden /> 退出
            </button>
          )}
        </div>
      </aside>
      )}

      {!detail && (
        <header className="sticky top-0 z-10 flex h-14 items-center gap-1 border-b border-border bg-background/85 px-3 backdrop-blur md:h-16 md:px-6">
          <h1 className="mr-auto text-base font-semibold md:text-lg">{title}</h1>
          <button
            type="button"
            className="chip h-9 max-w-[8.5rem] md:hidden"
            onClick={() => setPicker(true)}
            aria-label="切换来源"
          >
            <HardDrive className="size-4" />
            <span className="truncate">{source?.label ?? '来源'}</span>
          </button>
          <ThemeMenu />
        </header>
      )}

      {unauthorized ? (
        <div className="mx-auto max-w-sm px-6 py-20 text-center">
          <p className="text-[15px] font-medium">需要登录</p>
          <p className="mt-1.5 text-sm text-muted-foreground">会话过期了，登录后回到这里。</p>
          <a className="btn mt-6" href={`/login?next=${encodeURIComponent(location.pathname)}`}>
            去登录
          </a>
        </div>
      ) : loading && !config ? (
        <LoadingBlock label="正在连接" />
      ) : error && !config ? (
        <ErrorBox error={new ApiError(0, 'config', error)} onRetry={() => void reload()} />
      ) : (
        <main className={detail ? 'w-full pb-6' : 'mx-auto w-full max-w-6xl pb-28 md:pb-24'}>
          {source && !source.health.ok && !detail && (
            <div className="mx-2 mt-2 flex items-center gap-3 rounded-md bg-[var(--seal-soft)] px-3 py-2 text-sm md:mx-6">
              <span className="min-w-0 flex-1">
                来源「{source.label}」没连上{source.health.message ? `：${source.health.message}` : ''}
              </span>
              <button type="button" className="shrink-0 underline" onClick={() => void reload()}>
                重试
              </button>
            </div>
          )}
          <Outlet />
        </main>
      )}

      <MiniPlayer />

      {!detail && (
        <nav className="fixed inset-x-0 bottom-0 z-20 flex h-[56px] items-stretch border-t border-border bg-[var(--tabbar)] backdrop-blur safe-bottom md:hidden">
          {TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={({ isActive }) =>
                `flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] ${
                  isActive ? 'text-foreground' : 'text-muted-foreground'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span className={`flex size-9 items-center justify-center rounded-full ${isActive ? 'bg-accent' : ''}`}>
                    <tab.icon className={`size-[21px] ${isActive ? '' : 'opacity-80'}`} aria-hidden />
                  </span>
                  <span className={isActive ? 'font-medium' : ''}>{tab.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
      )}

      <Dialog open={picker} onClose={() => setPicker(false)} title="从哪里看">
        <div className="flex flex-col gap-1">
          {sources.map((item) => (
            <button
              key={item.id}
              type="button"
              className="flex min-h-11 items-center gap-2.5 rounded-md px-3 text-left hover:bg-accent"
              onClick={() => {
                select(item.id)
                setPicker(false)
              }}
            >
              <HardDrive className="size-5" />
              <span className="flex-1">{item.label}</span>
              {item.id === source?.id && <span className="text-xs text-seal">当前</span>}
            </button>
          ))}
        </div>
        <p className="mt-3 px-3 text-xs text-muted-foreground">每个来源是这台机器上挂着的一块地方，换一个就换一处文件。</p>
        <button type="button" className="icon-btn mx-auto mt-2 size-9" onClick={() => setPicker(false)} aria-label="关闭">
          <X className="size-4" />
        </button>
      </Dialog>
    </div>
  )
}
