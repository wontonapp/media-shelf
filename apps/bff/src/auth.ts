import { createHmac, timingSafeEqual } from 'node:crypto'

import '@fastify/cookie'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import type { Config } from './config.js'
import { loginPage } from './login.js'

const COOKIE = 'shelf_session'
const SESSION_DAYS = 30

function signSession(secret: string, issuedAt: string): string {
  return createHmac('sha256', secret).update(`session|${issuedAt}`).digest('base64url').slice(0, 32)
}

function constantEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * `none` is single-user local mode, `token` is one shared password stored in a
 * signed cookie. Bearer is accepted both for scripts and for the lulu bridge.
 */
export function registerAuth(app: FastifyInstance, config: Config): void {
  if (config.authMode === 'none') {
    app.decorateRequest('session', true)
    return
  }

  app.decorateRequest('session', false)

  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    const publicPaths = ['/login', '/api/health', '/m/']
    if (publicPaths.some((p) => req.url === p || req.url.startsWith(p))) return

    const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, '')
    if (bearer && constantEqual(bearer, config.authToken)) {
      req.session = true
      return
    }
    const cookie = req.cookies[COOKIE]
    if (cookie) {
      const [issuedAt, sig] = cookie.split('.')
      const age = Date.now() - Number(issuedAt)
      if (issuedAt && sig && age < SESSION_DAYS * 86_400_000 && constantEqual(sig, signSession(config.signingSecret, issuedAt))) {
        req.session = true
        return
      }
    }
    if (req.url.startsWith('/api/') || req.url.startsWith('/m/')) {
      return reply.code(401).send({ error: 'unauthorized', message: '请先登录' })
    }
    return reply.redirect('/login')
  })

  app.post('/login', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body ?? {}) as { token?: string; next?: string }
    if (!body.token || !constantEqual(body.token, config.authToken)) {
      return reply.code(401).type('text/html; charset=utf-8').send(loginPage('口令不对，回去再试一次。'))
    }
    const issuedAt = String(Date.now())
    const cookie = `${issuedAt}.${signSession(config.signingSecret, issuedAt)}`
    reply.setCookie(COOKIE, cookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: 'auto',
      path: '/',
      maxAge: SESSION_DAYS * 86_400,
    })
    const next = body.next && body.next.startsWith('/') && !body.next.startsWith('//') ? body.next : '/photos'
    return reply.redirect(next)
  })

  app.post('/api/logout', async (_req, reply) => {
    reply.clearCookie(COOKIE, { path: '/' })
    return { ok: true }
  })
}

declare module 'fastify' {
  interface FastifyRequest {
    session: boolean
  }
}
