import { cleanupRevokedUploads, purgeExpiredOriginals } from '../../apps/worker/src/extraction/intake.js'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { DbConnection } from '../bindings'
import { createUploadServer } from '../transport/upload'
import { createUploadStore } from '../transport/upload-store'

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name} before starting local intake`)
  return value
}

async function start() {
  const config = JSON.parse(readFileSync(required('LOANWICK_UPLOAD_SESSIONS'), 'utf8'))
  const endpoint = new URL(config.endpoint)
  const origin = new URL(required('LOANWICK_WEB_ORIGIN'))
  for (const url of [endpoint, origin]) {
    if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1'].includes(url.hostname) ||
        url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Expected a loopback origin')
  }
  const token = config.sessions.find((item: { id: string }) => item.id === 'worker')?.token
  if (!token) throw new Error('Missing local worker session')
  const key = readFileSync(required('LOANWICK_UPLOAD_KEY'))
  const cert = readFileSync(required('LOANWICK_UPLOAD_CERT'))
  const root = required('LOANWICK_UPLOAD_DIR')
  const store = createUploadStore(root)
  const port = Number(process.env.LOANWICK_UPLOAD_PORT ?? 9443)
  const worker = await new Promise<DbConnection>((resolve, reject) => {
    DbConnection.builder().withUri(endpoint.origin).withDatabaseName(config.database).withToken(token)
      .onConnect(client => client.subscriptionBuilder().onApplied(() => resolve(client))
        .onError(() => reject(new Error('Worker subscription failed'))).subscribe(['SELECT * FROM worker_upload_grants', 'SELECT * FROM worker_downloads']))
      .onConnectError(() => reject(new Error('Worker connection failed'))).build()
  })
  const reconcile = () => {
    try {
      purgeExpiredOriginals(root, Date.now(), worker.db.workerUploadGrants.iter())
      cleanupRevokedUploads(root, Date.now(), worker.db.workerUploadGrants.iter())
    } catch {
      console.warn('Document cleanup incomplete. Will retry in one hour.')
    }
  }
  reconcile()
  const timer = setInterval(reconcile, 60 * 60 * 1000).unref()
  const server = createUploadServer({ key, cert, originalRoot: root, allowedOrigin: origin.origin }, worker, store)
  server.once('close', () => clearInterval(timer))
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  console.log(`Local intake ready at https://127.0.0.1:${port}/documents/upload`)
  const close = () => server.close(() => worker.disconnect())
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
}

start().catch(() => {
  console.error('Local intake could not start. Check the loopback database, worker session and TLS configuration.')
  process.exit(1)
})
