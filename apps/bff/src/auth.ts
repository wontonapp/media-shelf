import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import '@fastify/cookie'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { createRemoteJWKSet, decodeJwt, jwtVerify, type JWTPayload } from 'jose'

import type { Config } from './config.js'
import { loginPage } from './login.js'

const COOKIE = 'shelf_session'
const SESSION_DAYS = 30
const FAIL_WINDOW_MS = 15 * 60_000
const FAIL_LIMIT = 10
const PUBLIC_PATHS: Record<string, true> = { '/login': true, '/api/health': true }

/**
 * Truncated hashes make the compare fixed-length, so the length itself does
 * not leak through timing.
 */
function constantEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest()
  return timingSafeEqual(digest(a), digest(b))
}

function signSession(secret: string, issuedAt: string): string {
  return createHmac('sha256', secret).update(`session|${issuedAt}`).digest('base64url').slice(0, 32)
}

function headerString(value: string | string[] | undefined): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function bearerOf(req: FastifyRequest): string | null {
  return /^Bearer ([^ ]+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? null
}

/** Only same-origin paths; `//host` and `/\host` both escape in real browsers. */
export function safeNext(value: unknown): string | null {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what we filter
  if (typeof value !== 'string' || !/^\/(?![/\\])/.test(value) || /[\u0000-\u001f]/.test(value)) return null
  return value
}

interface Failure {
  count: number
  until: number
}

/**
 * `none` is single-user local mode, `token` is one shared password stored in a
 * signed cookie, `oidc` trusts short-lived JWTs from the lulu shell. Bearer is
 * accepted both for scripts and for the lulu bridge.
 */
export function registerAuth(app: FastifyInstance, config: Config): void {
  const failures = new Map<string, Failure>()
  const jwks = config.oidc
    ? createRemoteJWKSet(new URL(config.oidc.jwksUrl), { timeoutDuration: 5_000, cooldownDuration: 30_000 })
    : null

  app.decorateRequest('session', config.authMode === 'none')
  app.decorateRequest('identity', null)
  app.decorateRequest('identityExpiresAt', null)

  async function verify(token: string): Promise<JWTPayload | null> {
    if (!jwks || !config.oidc) return null
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: config.oidc.issuer,
        audience: config.oidc.audience,
        algorithms: ['EdDSA', 'RS256'],
        clockTolerance: 10,
      })
      return payload
    } catch {
      return null
    }
  }

  function lockWait(key: string): number | null {
    const failure = failures.get(key)
    if (!failure || failure.until <= Date.now() || failure.count < FAIL_LIMIT) return null
    return Math.ceil((failure.until - Date.now()) / 1000)
  }

  function recordFailure(key: string): void {
    const now = Date.now()
    const record = failures.get(key)
    const next = record && record.until > now ? record : { count: 0, until: now + FAIL_WINDOW_MS }
    next.count += 1
    failures.set(key, next)
    if (failures.size > 10_000) failures.clear()
  }

  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    const bearer = bearerOf(req)
    const luluToken = headerString(req.headers['x-lulu-token'])

    if (config.authMode === 'oidc') {
      const token = luluToken ?? bearer
      if (token) {
        const payload = await verify(token)
        if (payload && typeof payload.exp === 'number') {
          req.session = true
          req.identity = token
          req.identityExpiresAt = payload.exp * 1000
        }
      }
    } else if (luluToken) {
      req.identity = luluToken
      try {
        const payload = decodeJwt(luluToken)
        req.identityExpiresAt = typeof payload.exp === 'number' ? payload.exp * 1000 : null
      } catch {
        req.identityExpiresAt = null
      }
    }

    if (config.authMode === 'none') {
      req.session = true
      return
    }

    if (bearer && config.authMode === 'token') {
      const wait = lockWait(req.ip)
      if (wait) {
        return req.url.startsWith('/api/')
          ? reply.code(429).header('retry-after', String(wait)).send({ error: 'too_many', message: '试得太多，歇一会儿再来' })
          : reply.code(429).header('retry-after', String(wait)).type('text/html; charset=utf-8').send(loginPage('试得太多，歇一会儿再来。'))
      }
      if (constantEqual(bearer, config.authToken)) {
        req.session = true
        failures.delete(req.ip)
      } else {
        recordFailure(req.ip)
      }
    }
    if (!req.session && config.authMode === 'token') {
      const cookie = req.cookies[COOKIE]
      const [issuedAt, sig] = cookie?.split('.') ?? []
      const age = Date.now() - Number(issuedAt)
      if (
        issuedAt &&
        sig &&
        Number.isFinite(age) &&
        age >= 0 &&
        age < SESSION_DAYS * 86_400_000 &&
        constantEqual(sig, signSession(config.signingSecret, issuedAt))
      ) {
        req.session = true
      }
    }
    if (req.session) return

    const path = req.url.split('?')[0]!
    if (PUBLIC_PATHS[path] || path.startsWith('/m/')) return
    // The oidc shell carries its token in JS, not on the document request.
    if (config.authMode === 'oidc' && req.method === 'GET' && !path.startsWith('/api/')) return
    if (path.startsWith('/api/')) {
      return reply.code(401).send({ error: 'unauthorized', message: '请先登录' })
    }
    return reply.redirect('/login')
  })

  app.post('/login', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body ?? {}) as { token?: unknown; next?: unknown }
    const token = typeof body.token === 'string' ? body.token : ''
    const next = safeNext(body.next)
    const key = req.ip
    const wait = lockWait(key)
    if (wait) {
      return reply
        .code(429)
        .header('retry-after', String(wait))
        .type('text/html; charset=utf-8')
        .send(loginPage('试得太多，歇一会儿再来。', next ?? ''))
    }

    if (config.authMode !== 'token' || !config.authToken) {
      return reply.code(401).type('text/html; charset=utf-8').send(loginPage('这个实例由噜噜登录，请从噜噜里打开。', next ?? ''))
    }
    if (!token || !constantEqual(token, config.authToken)) {
      recordFailure(key)
      return reply.code(401).type('text/html; charset=utf-8').send(loginPage('口令不对，回去再试一次。', next ?? ''))
    }

    failures.delete(key)
    const issuedAt = String(Date.now())
    const cookie = `${issuedAt}.${signSession(config.signingSecret, issuedAt)}`
    reply.setCookie(COOKIE, cookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.trustProxy ? 'auto' : false,
      path: '/',
      maxAge: SESSION_DAYS * 86_400,
    })
    return reply.redirect(next ?? '/photos')
  })

  app.post('/api/logout', async (_req, reply) => {
    reply.clearCookie(COOKIE, { path: '/' })
    return { ok: true }
  })
}

declare module 'fastify' {
  interface FastifyRequest {
    session: boolean
    /** Short-lived lulu token; set even when the route itself is public. */
    identity: string | null
    identityExpiresAt: number | null
  }
}
