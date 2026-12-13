import { createApp } from './app'
import { loadConfig } from './config'

const config = loadConfig()
const app = createApp(config)

const port = await app.listen()
app.logger.event('server.listening', {
  port,
  origins: config.allowedOrigins.length,
  trustProxyHops: config.trustProxyHops,
})

let shuttingDown = false
function shutdown(signal: string): void {
  if (shuttingDown) return
  shuttingDown = true
  app.logger.event('server.shutdown', { signal })
  void app.close().then(() => process.exit(0))
  setTimeout(() => process.exit(0), 5000).unref()
}
process.on('SIGTERM', () => {
  shutdown('SIGTERM')
})
process.on('SIGINT', () => {
  shutdown('SIGINT')
})
