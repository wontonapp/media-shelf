import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { runAdapterContract, runWriteContract } from '@media-shelf/adapter-core/contract'

import { LuluFilesAdapter } from '../src/adapters/lulu-files'
import { ExchangeToken } from '../src/sources'
import { luluCase, startFakeLulu, testUrls, tokenProvider, type FakeLulu } from './fake-lulu.js'

const IDENTITY_TOKEN = 'identity-token'
const SERVICE_TOKEN = 'service-token'

let fake: FakeLulu

beforeAll(async () => {
  fake = await startFakeLulu()
})

afterAll(async () => {
  await fake.close()
})

runAdapterContract('lulu-files', () => luluCase(fake, SERVICE_TOKEN))
runWriteContract('lulu-files writes', async () => {
  const own = await startFakeLulu()
  const base = await luluCase(own, SERVICE_TOKEN)
  return {
    ...base,
    cleanup: async () => {
      await base.cleanup()
      await own.close()
    },
  }
})

describe('lulu auth', () => {
  it('rejects a wrong token with a readable 401', async () => {
    const adapter = new LuluFilesAdapter({
      id: 'lulu',
      label: '噜噜',
      baseUrl: fake.url,
      urls: testUrls,
      tokens: tokenProvider('wrong'),
    })
    await expect(adapter.list()).rejects.toMatchObject({ status: 401 })
  })

  it('exchanges an identity for an app token and caches it', async () => {
    const exchange = new ExchangeToken(fake.url, 'media-shelf', IDENTITY_TOKEN)
    const adapter = new LuluFilesAdapter({
      id: 'lulu',
      label: '噜噜',
      baseUrl: fake.url,
      urls: testUrls,
      tokens: exchange,
    })
    const page = await adapter.list({ limit: 5 })
    expect(page.items.length).toBeGreaterThan(0)
    const first = await exchange.getToken()
    expect(await exchange.getToken()).toBe(first)
  })

  it('refreshes once after a 401', async () => {
    let calls = 0
    const rotating = {
      async getToken() {
        calls++
        return calls === 1 ? 'stale' : SERVICE_TOKEN
      },
      invalidate() {},
    }
    const adapter = new LuluFilesAdapter({
      id: 'lulu',
      label: '噜噜',
      baseUrl: fake.url,
      urls: testUrls,
      tokens: rotating,
    })
    const page = await adapter.list({ limit: 1 })
    expect(page.items).toHaveLength(1)
    expect(calls).toBe(2)
  })
})
