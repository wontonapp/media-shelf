import { createHash } from 'node:crypto'

import { MediaError, type MediaSourceAdapter } from '@media-shelf/adapter-core'
import type { FastifyRequest } from 'fastify'

import type { Config } from './config.js'
import { LuluFilesAdapter, type LuluTokenProvider } from './adapters/lulu-files.js'
import { LocalFsAdapter } from './adapters/local-fs.js'
import type { Signer } from './sign.js'

const TOKEN_TTL_MS = 15 * 60_000
const REFRESH_BEFORE_MS = 60_000

/** Long-lived service credential from the environment. */
class ServiceToken implements LuluTokenProvider {
  constructor(private readonly token: string) {}
  async getToken() {
    return this.token
  }
}

/**
 * The browser hands over an app JWT minted by `zing.use('auth')`. It is short
 * lived, so nothing is cached here.
 */
class RequestToken implements LuluTokenProvider {
  constructor(private readonly token: string) {}
  async getToken() {
    return this.token
  }
}

/**
 * Exchanges the caller's lulu identity for an audience-scoped app token
 * (`POST /api/auth/app-token`, design 6.2). Without an identity the caller
 * decides whether a service token may stand in.
 */
export class ExchangeToken implements LuluTokenProvider {
  private cached: { token: string; expiresAt: number } | null = null

  constructor(
    private readonly baseUrl: string,
    private readonly audience: string,
    private readonly identity: string | null,
  ) {}

  invalidate(): void {
    this.cached = null
  }

  async getToken(): Promise<string> {
    if (this.cached && this.cached.expiresAt - REFRESH_BEFORE_MS > Date.now()) return this.cached.token
    if (!this.identity) throw new MediaError(401, 'lulu_identity_missing', '先在噜噜里登录，或配置 LULU_SERVICE_TOKEN')
    const res = await fetch(`${this.baseUrl}/api/auth/app-token`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.identity}`, 'content-type': 'application/json' },
      body: JSON.stringify({ audience: this.audience }),
      signal: AbortSignal.timeout(20_000),
    })
    if (!res.ok) {
      throw new MediaError(401, 'lulu_token_failed', `噜噜没给应用令牌（${res.status}）`)
    }
    const body = (await res.json()) as { token: string; expiresIn?: number }
    const ttl = Math.min((body.expiresIn ?? TOKEN_TTL_MS / 1000) * 1000, TOKEN_TTL_MS)
    this.cached = { token: body.token, expiresAt: Date.now() + ttl }
    return body.token
  }
}

function tokenFor(
  config: Config,
  identity: string | null,
  exchangeFor: (identity: string) => ExchangeToken,
): LuluTokenProvider {
  if (!config.lulu) throw new MediaError(500, 'no_lulu', '没有配置噜噜来源')

  switch (config.lulu.tokenMode) {
    case 'request':
      if (!identity) throw new MediaError(401, 'lulu_identity_missing', '先在噜噜里登录')
      return new RequestToken(identity)
    case 'exchange':
      if (identity) return exchangeFor(identity)
      throw new MediaError(401, 'lulu_identity_missing', '先在噜噜里登录，或刷新页面')
    default:
      return new ServiceToken(config.lulu.serviceToken)
  }
}

export type AdapterFor = (req: FastifyRequest, sourceId: string, identity?: string | null) => MediaSourceAdapter

/**
 * The local source is shared; lulu adapters are rebuilt per request so they
 * carry the caller's token.
 */
export function sourceRegistry(config: Config, signer: Signer): AdapterFor {
  // One exchanger per user and audience so a folder of thumbnails mints one app token.
  const exchanges = new Map<string, { provider: ExchangeToken; at: number }>()
  const exchangeFor = (identity: string): ExchangeToken => {
    const key = createHash('sha256')
      .update(`${config.lulu?.url ?? ''}|${config.lulu?.audience ?? ''}|${identity}`)
      .digest('hex')
    const hit = exchanges.get(key)
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.provider
    const provider = new ExchangeToken(config.lulu!.url, config.lulu!.audience, identity)
    exchanges.set(key, { provider, at: Date.now() })
    if (exchanges.size > 500) {
      const oldest = exchanges.keys().next().value
      if (oldest !== undefined) exchanges.delete(oldest)
    }
    return provider
  }

  const local = config.mediaRoot
    ? new LocalFsAdapter({
        id: 'local',
        label: config.mediaLabel,
        root: config.mediaRoot,
        urls: signer.urls,
        capabilities: { write: config.localWrite },
      })
    : null

  return function adapterFor(req: FastifyRequest, sourceId: string, identity?: string | null): MediaSourceAdapter {
    if (sourceId === 'local' && local) return local
    if (sourceId === 'lulu' && config.lulu) {
      return new LuluFilesAdapter({
        id: 'lulu',
        label: config.lulu.label,
        baseUrl: config.lulu.url,
        urls: signer.urls,
        capabilities: { write: true },
        tokens: tokenFor(config, identity ?? req.identity, exchangeFor),
      })
    }
    throw new MediaError(404, 'source_not_found', '没有这个来源')
  }
}
