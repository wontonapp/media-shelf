import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

export type AuthMode = 'none' | 'token' | 'oidc'
export type LuluTokenMode = 'service' | 'request' | 'exchange'

export interface Config {
  port: number
  host: string
  authMode: AuthMode
  authToken: string
  signingSecret: string
  dataDir: string
  mediaRoot: string | null
  mediaLabel: string
  localWrite: boolean
  lulu: {
    url: string
    label: string
    tokenMode: LuluTokenMode
    serviceToken: string
    audience: string
  } | null
  maxUploadMb: number
  thumbMaxSourceMb: number
  publicOrigin: string | null
}

class ConfigError extends Error {}

function env(name: string): string | undefined {
  const raw = process.env[name]
  return raw === undefined || raw === '' ? undefined : raw
}

function positiveInt(name: string, fallback: number): number {
  const raw = env(name)
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0) throw new ConfigError(`${name} 必须是正整数`)
  return value
}

/** Reads configuration once; anything missing stops the process with a readable message. */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const authMode = (source.AUTH_MODE ?? 'none') as AuthMode
  if (!['none', 'token', 'oidc'].includes(authMode)) {
    throw new ConfigError('AUTH_MODE 只能是 none、token 或 oidc')
  }
  if (authMode === 'oidc') {
    throw new ConfigError('AUTH_MODE=oidc 还没接上，先用 none 或 token（见 README）')
  }
  const authToken = source.AUTH_TOKEN ?? ''
  if (authMode === 'token' && authToken.length < 8) {
    throw new ConfigError('AUTH_MODE=token 时必须设置至少 8 位的 AUTH_TOKEN')
  }
  const signingSecret = source.SIGNING_SECRET ?? randomBytes(32).toString('hex')
  const dataDir = resolve(source.DATA_DIR ?? './data')

  const mediaRoot = source.MEDIA_ROOT ? resolve(source.MEDIA_ROOT) : null
  const luluUrl = source.LULU_URL?.replace(/\/+$/, '') ?? null
  if (!mediaRoot && !luluUrl) {
    throw new ConfigError('至少要配置一个来源：MEDIA_ROOT（本地目录）或 LULU_URL（噜噜）')
  }
  mkdirSync(dataDir, { recursive: true })

  const tokenMode = (source.LULU_TOKEN_MODE ?? 'service') as LuluTokenMode
  if (!['service', 'request', 'exchange'].includes(tokenMode)) {
    throw new ConfigError('LULU_TOKEN_MODE 只能是 service、request 或 exchange')
  }
  if (luluUrl && tokenMode === 'service' && !source.LULU_SERVICE_TOKEN) {
    throw new ConfigError('LULU_TOKEN_MODE=service 时必须设置 LULU_SERVICE_TOKEN')
  }

  return {
    port: positiveInt('PORT', 3760),
    host: source.HOST ?? '0.0.0.0',
    authMode,
    authToken,
    signingSecret,
    dataDir,
    mediaRoot,
    mediaLabel: source.MEDIA_LABEL ?? '本机文件',
    localWrite: source.LOCAL_READONLY !== '1',
    lulu: luluUrl
      ? {
          url: luluUrl,
          label: source.LULU_LABEL ?? '噜噜',
          tokenMode,
          serviceToken: source.LULU_SERVICE_TOKEN ?? '',
          audience: source.LULU_AUDIENCE ?? 'media-shelf',
        }
      : null,
    maxUploadMb: positiveInt('MAX_UPLOAD_MB', 8192),
    thumbMaxSourceMb: positiveInt('THUMB_MAX_SOURCE_MB', 300),
    publicOrigin: source.PUBLIC_ORIGIN?.replace(/\/+$/, '') ?? null,
  }
}
