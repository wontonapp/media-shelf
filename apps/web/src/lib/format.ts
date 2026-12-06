export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

export function formatDuration(seconds?: number): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return ''
  if (seconds < 1) return '0:00'
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

const DAY = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
const TIME = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' })

export function dayLabel(ms: number): string {
  const date = new Date(ms)
  const today = new Date()
  const startToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  const startDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const diff = Math.round((startToday - startDay) / 86_400_000)
  if (diff === 0) return '今天'
  if (diff === 1) return '昨天'
  return DAY.format(date)
}

export function monthLabel(ms: number): string {
  const date = new Date(ms)
  const now = new Date()
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1} 月`
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`
}

export function clockLabel(ms: number): string {
  return TIME.format(new Date(ms))
}

export function takenAtOf(item: { takenAt?: number; createdAt: number; updatedAt: number }): number {
  return item.takenAt ?? item.createdAt ?? item.updatedAt
}

export function parentPath(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx <= 0 ? '/' : path.slice(0, idx)
}

export function joinPath(parent: string, name: string): string {
  return parent === '/' ? `/${name}` : `${parent}/${name}`
}

export function fileKindLabel(name: string, mime: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (ext) return ext.toUpperCase()
  if (mime) return mime.split('/').pop()?.toUpperCase() ?? ''
  return '文件'
}
