import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { Film, FolderOpen, Images, LogOut, Music, Moon, Sun, SunMoon } from 'lucide-react'
import { useCallback } from 'react'

import { ApiError, logout } from '../lib/api'
import { ErrorBox, LoadingBlock } from './feedback'
import { useShellTheme, useTheme } from '../lib/theme'
import { useSource } from '../lib/source'
import { useZing } from '../lib/zing'
import { MiniPlayer } from '../player/mini-player'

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
  const { mode, dark, setMode } = useTheme()
  const onShellTheme = useShellTheme()
  useZing(onShellTheme)
  const { config, source, sources, select, unauthorized, loading, error, reload } = useSource()

  const cycleTheme = useCallback(() => {
    setMode(mode === 'system' ? (dark ? 'light' : 'dark') : mode === 'dark' ? 'light' : 'system')
  }, [mode, dark, setMode])

  const title = TITLES[Object.keys(TITLES).find((p) => pathname.startsWith(p)) ?? '/photos'] ?? '架子'
  const ThemeIcon = mode === 'system' ? SunMoon : dark ? Moon : Sun

  return (
    <div className="min-h-full md:pl-[232px]">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-[232px] flex-col border-r border-border bg-[var(--muted)]/60 px-3 py-5 md:flex">
        <div className="px-3 pb-6">
          <span className="text-lg font-semibold tracking-tight">架子</span>
          <p className="mt-0.5 text-xs text-muted-foreground">相册、文件、音乐、影视</p>
        </div>
        <nav className="flex flex-col gap-1">
          {TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={({ isActive }) =>
                `flex min-h-11 items-center gap-3 rounded-md px-3 text-sm transition-colors ${
                  isActive ? 'bg-card font-medium shadow-sm' : 'text-muted-foreground hover:bg-card/70 hover:text-foreground'
                }`
              }
            >
              <tab.icon className="size-[18px]" aria-hidden /> {tab.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-2 px-1">
          {sources.length > 1 && (
            <label className="block text-xs text-muted-foreground">
              来源
              <select
                className="field mt-1 h-9 py-1 text-sm"
                value={source?.id ?? ''}
                onChange={(event) => select(event.target.value)}
              >
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} {s.health.ok ? '' : '（没连上）'}
                  </option>
                ))}
              </select>
            </label>
          )}
          {config?.authMode === 'token' && (
            <button type="button" className="btn btn-ghost justify-start text-sm" onClick={() => void logout().then(() => location.reload())}>
              <LogOut className="size-4" aria-hidden /> 退出
            </button>
          )}
        </div>
      </aside>

      <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur md:h-16 md:px-6">
        <h1 className="mr-auto text-base font-semibold md:text-lg">{title}</h1>
        {sources.length > 1 && (
          <select
            aria-label="来源"
            className="h-9 max-w-[7.5rem] rounded-md border border-border bg-transparent px-2 text-sm md:hidden"
            value={source?.id ?? ''}
            onChange={(event) => select(event.target.value)}
          >
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={cycleTheme}
          aria-label={mode === 'system' ? '跟随系统配色' : dark ? '暗色' : '亮色'}
          title={mode === 'system' ? '跟随系统配色' : dark ? '暗色' : '亮色'}
        >
          <ThemeIcon className="size-[18px]" />
        </button>
      </header>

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
        <main className="mx-auto w-full max-w-6xl pb-28 md:pb-24">
          {source && !source.health.ok && (
            <div className="mx-2 mt-2 flex items-center gap-3 rounded-md border border-[var(--warn)]/40 bg-[var(--seal-soft)] px-3 py-2 text-sm md:mx-6">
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
            <tab.icon className="size-[21px]" aria-hidden />
            {tab.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
