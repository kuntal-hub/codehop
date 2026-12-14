import { afterEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config'
import { startServer, type TestServer } from './helpers'

let server: TestServer | undefined
afterEach(async () => {
  await server?.close()
  server = undefined
})

describe('deployment safety', () => {
  it('refuses to start on Render with the test-only restart endpoint enabled', () => {
    expect(() => loadConfig({ ENABLE_TEST_RESET: '1', RENDER: 'true' })).toThrow(
      /ENABLE_TEST_RESET/,
    )
    expect(loadConfig({ ENABLE_TEST_RESET: '1' }).enableTestReset).toBe(true)
    expect(loadConfig({ RENDER: 'true' }).enableTestReset).toBe(false)
  })

  it('keeps /debug/ip off unless ENABLE_IP_DEBUG=1', async () => {
    expect(loadConfig({}).enableIpDebug).toBe(false)
    server = await startServer()
    const res = await fetch(`${server.httpUrl}/debug/ip`)
    expect(res.status).toBe(404)
  })

  it('shows callers only how their own address arrived', async () => {
    server = await startServer({ enableIpDebug: true, trustProxyHops: 1 })
    const res = await fetch(`${server.httpUrl}/debug/ip`, {
      headers: { 'X-Forwarded-For': '9.9.9.9, 1.2.3.4' },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toMatchObject({
      socketAddress: '127.0.0.1',
      xForwardedFor: '9.9.9.9, 1.2.3.4',
      trustProxyHops: 1,
      chosenIp: '1.2.3.4',
    })
  })
})
