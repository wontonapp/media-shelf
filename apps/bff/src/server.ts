import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import fastifyStatic from '@fastify/static'
import Fastify from 'fastify'

import { MediaError } from '@media-shelf/adapter-core'

import { registerApiRoutes } from './api.js'
import { registerAuth } from './auth.js'
import { loadConfig, type Config } from './config.js'
import { loginPage } from './login.js'
import { registerMediaRoutes } from './media.js'
import { createSigner } from './sign.js'
import { sourceRegistry } from './sources.js'
import { ThumbnailService } from './thumbs.js'
import { TicketService } from './tickets.js'

const here = dirname(fileURLToPath(import.meta.url))
export const WEB_DIST = join(here, '..', '..', 'web', 'dist')

export async function build(config: Config = loadConfig()) {
  const level = process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info')
  const app = Fastify({ logger: { level }, trustProxy: config.trustProxy })
  const signer = createSigner(config.signingSecret, config.publicOrigin ?? '')
  const adapterFor = sourceRegistry(config, signer)
  const thumbs = new ThumbnailService(config.dataDir, config.thumbMaxSourceMb)
  const tickets = new TicketService()
  app.decorate('tickets', tickets)
  await thumbs.init()

  await app.register(cookie)
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))),
  )
  await app.register(multipart, { limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 }, throwFileSizeLimit: true })

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff')
    reply.header('referrer-policy', 'same-origin')
  })

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof MediaError) {
      return reply.code(err.status).send({ error: err.code, message: err.message })
    }
    const status = typeof err === 'object' && err !== null && 'statusCode' in err && typeof err.statusCode === 'number' ? err.statusCode : 500
    if (status >= 500) req.log.error(err)
    const message = err instanceof Error ? err.message : '服务器没接住，再试一次'
    return reply.code(status).send({
      error: status >= 500 ? 'internal' : 'bad_request',
      message: status >= 500 ? '服务器没接住，再试一次' : message,
    })
  })

  registerAuth(app, config)
  app.get<{ Querystring: { next?: string } }>('/login', async (req, reply) =>
    reply
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-store')
      .send(loginPage('', req.query.next ?? '')),
  )
  registerMediaRoutes(app, { config, signer, adapterFor, thumbs, tickets })
  registerApiRoutes(app, { config, signer, adapterFor, tickets })

  if (existsSync(join(WEB_DIST, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: WEB_DIST,
      maxAge: '30d',
      setHeaders: (res, path) => {
        if (path.endsWith('index.html') || path.endsWith('sw.js')) res.setHeader('cache-control', 'no-cache')
      },
    })
    app.setNotFoundHandler((req, reply) => {
      const missesChunk = req.url.startsWith('/assets/')
      if (req.method !== 'GET' || missesChunk || req.url.startsWith('/api/') || req.url.startsWith('/m/')) {
        return reply.code(404).send({ error: 'not_found', message: '没有这个地址' })
      }
      return reply.sendFile('index.html', { maxAge: 0, cacheControl: false })
    })
  }

  return app
}

declare module 'fastify' {
  interface FastifyInstance {
    tickets: TicketService
  }
}

async function main(): Promise<void> {
  let config: Config
  try {
    config = loadConfig()
  } catch (err) {
    console.error(`配置有问题：${(err as Error).message}`)
    process.exit(1)
  }
  const app = await build(config)
  await app.listen({ port: config.port, host: config.host })
  app.log.info(`media-shelf 在 http://${config.host}:${config.port}`)
  if (config.authMode === 'none') app.log.warn('AUTH_MODE=none：同一网络里谁都能打开')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
