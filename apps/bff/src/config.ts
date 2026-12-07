import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

export type AuthMode = 'none' | 'token' | 'oidc'
export type LuluTokenMode = 'service' | 'request' | 'exchange'

export interface OidcConfig {
  issuer: string
  audience: string
  jwksUrl: string
}

export interface Config {
  port: number
  host: string
  trustProxy: boolean
  authMode: AuthMode
  authToken: string
  signingSecret: string
  oidc: OidcConfig | null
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

/** Well-known values people forget to change after copying .env.example. */
const PLACEHOLDER_TOKENS: Record<string, true> = {
  'change-me-please': true,
  'change-me': true,
  changeme: true,
  password: true,
  '12345678': true,
  '123456789': true,
}

function env(source: NodeJS.ProcessEnv, name: string): string | undefined {
  const raw = source[name]
  if (typeof raw !== 'string') return undefined
  const value = raw.trim()
  return value === '' ? undefined : value
}

function positiveInt(source: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env(source, name)
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0) throw new ConfigError(`${name} 必须是正整数`)
  return value
}

/** Reads configuration once; anything missing stops the process with a readable message. */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const authMode = (env(source, 'AUTH_MODE') ?? 'token') as AuthMode
  if (!['none', 'token', 'oidc'].includes(authMode)) {
    throw new ConfigError('AUTH_MODE 只能是 none、token 或 oidc')
  }
  const authToken = env(source, 'AUTH_TOKEN') ?? ''
  if (PLACEHOLDER_TOKENS[authToken.toLowerCase()]) {
    throw new ConfigError('AUTH_TOKEN 还是示例里的占位口令，换一个别人猜不到的')
  }
  if (authMode === 'token' && authToken.length < 8) {
    throw new ConfigError('AUTH_MODE=token 时必须设置至少 8 位的 AUTH_TOKEN')
  }

  let oidc: OidcConfig | null = null
  if (authMode === 'oidc') {
    const issuer = env(source, 'OIDC_ISSUER')
    const audience = env(source, 'OIDC_AUDIENCE')
    const jwksUrl = env(source, 'OIDC_JWKS_URL')
    if (!issuer || !audience || !jwksUrl) {
      throw new ConfigError('AUTH_MODE=oidc 时必须设置 OIDC_ISSUER、OIDC_AUDIENCE 和 OIDC_JWKS_URL')
    }
    try {
      new URL(jwksUrl)
    } catch {
      throw new ConfigError('OIDC_JWKS_URL 必须是完整地址')
    }
    oidc = { issuer, audience, jwksUrl }
  }

  const configuredSecret = env(source, 'SIGNING_SECRET')
  if (configuredSecret !== undefined && Buffer.byteLength(configuredSecret) < 32) {
    throw new ConfigError('SIGNING_SECRET 至少 32 个字节；留空则每次启动随机生成')
  }
  const signingSecret = configuredSecret ?? randomBytes(32).toString('hex')

  const dataDir = resolve(env(source, 'DATA_DIR') ?? './data')
  const mediaRootValue = env(source, 'MEDIA_ROOT')
  const mediaRoot = mediaRootValue ? resolve(mediaRootValue) : null
  const luluUrl = env(source, 'LULU_URL')?.replace(/\/+$/, '') ?? null
  if (!mediaRoot && !luluUrl) {
    throw new ConfigError('至少要配置一个来源：MEDIA_ROOT（本地目录）或 LULU_URL（噜噜）')
  }
  mkdirSync(dataDir, { recursive: true })

  const tokenMode = (env(source, 'LULU_TOKEN_MODE') ?? 'service') as LuluTokenMode
  if (!['service', 'request', 'exchange'].includes(tokenMode)) {
    throw new ConfigError('LULU_TOKEN_MODE 只能是 service、request 或 exchange')
  }
  const serviceToken = env(source, 'LULU_SERVICE_TOKEN') ?? ''
  if (luluUrl && tokenMode === 'service' && !serviceToken) {
    throw new ConfigError('LULU_TOKEN_MODE=service 时必须设置 LULU_SERVICE_TOKEN')
  }

  return {
    port: positiveInt(source, 'PORT', 3760),
    host: env(source, 'HOST') ?? '0.0.0.0',
    trustProxy: env(source, 'TRUST_PROXY') === '1',
    authMode,
    authToken,
    signingSecret,
    oidc,
    dataDir,
    mediaRoot,
    mediaLabel: env(source, 'MEDIA_LABEL') ?? '本机文件',
    localWrite: env(source, 'LOCAL_READONLY') !== '1',
    lulu: luluUrl
      ? {
          url: luluUrl,
          label: env(source, 'LULU_LABEL') ?? '噜噜',
          tokenMode,
          serviceToken,
          audience: env(source, 'LULU_AUDIENCE') ?? 'media-shelf',
        }
      : null,
    maxUploadMb: positiveInt(source, 'MAX_UPLOAD_MB', 8192),
    thumbMaxSourceMb: positiveInt(source, 'THUMB_MAX_SOURCE_MB', 300),
    publicOrigin: env(source, 'PUBLIC_ORIGIN')?.replace(/\/+$/, '') ?? null,
  }
}
