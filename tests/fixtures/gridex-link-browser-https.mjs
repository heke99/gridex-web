import { execFile } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import { chromium } from 'playwright'

const webHost = 'gridex.fixture.test'
const portalHost = 'flexexa.fixture.example'

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close(error => {
      if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error)
      else resolve()
    })
    server.closeAllConnections()
  })
}

export async function createBrowserSites({ web, portal }) {
  const directory = await mkdtemp(join(tmpdir(), 'gridex-link-browser-'))
  const servers = []
  const allowedOrigins = new Set()
  let browser
  let closing
  const close = () => closing ??= (async () => {
    try {
      await browser?.close()
    } finally {
      try {
        await Promise.all(servers.map(closeServer))
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    }
  })()

  try {
    const keyFile = join(directory, 'key.pem')
    const certFile = join(directory, 'cert.pem')
    await promisify(execFile)('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '1',
      '-subj', `/CN=${webHost}`, '-addext', `subjectAltName=DNS:${webHost},DNS:${portalHost}`,
      '-keyout', keyFile, '-out', certFile])
    const [key, cert] = await Promise.all([readFile(keyFile), readFile(certFile)])
    const publicKey = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })
    const pin = createHash('sha256').update(publicKey).digest('base64')

    const listen = async (host, handle) => {
      const server = createServer({ key, cert }, async (incoming, outgoing) => {
        try {
          const authority = `${host}:${server.address().port}`
          const origin = `https://${authority}`
          const url = new URL(incoming.url, origin)
          if (incoming.headers.host !== authority || url.origin !== origin) {
            outgoing.writeHead(421).end('Unexpected fixture host')
            return
          }

          const headers = new Headers()
          for (let index = 0; index < incoming.rawHeaders.length; index += 2) {
            headers.append(incoming.rawHeaders[index], incoming.rawHeaders[index + 1])
          }
          const method = incoming.method
          const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(incoming)
          const response = await handle(new Request(url, { method, headers, body, duplex: 'half' }))

          const location = response.headers.get('location')
          if (response.status >= 300 && response.status < 400 && location && !allowedOrigins.has(new URL(location, url).origin)) {
            outgoing.writeHead(502).end('Redirect outside the browser fixture')
            return
          }
          const bytes = Buffer.from(await response.arrayBuffer())
          for (const [name, value] of response.headers) {
            if (name !== 'set-cookie') outgoing.setHeader(name, value)
          }
          const cookies = response.headers.getSetCookie()
          if (cookies.length > 0) outgoing.setHeader('Set-Cookie', cookies)
          outgoing.writeHead(response.status).end(bytes)
        } catch (error) {
          if (outgoing.headersSent) outgoing.destroy(error)
          else outgoing.writeHead(500).end('Loopback browser fixture failed')
        }
      })
      servers.push(server)
      await once(server.listen(0, '127.0.0.1'), 'listening')
      const origin = `https://${host}:${server.address().port}`
      allowedOrigins.add(origin)
      return origin
    }

    const webOrigin = await listen(webHost, web)
    const portalOrigin = await listen(portalHost, portal)
    browser = await chromium.launch({
      headless: true,
      ...(existsSync('/usr/bin/chromium') && { executablePath: '/usr/bin/chromium' }),
      args: [
        `--host-resolver-rules=MAP ${webHost} 127.0.0.1, MAP ${portalHost} 127.0.0.1, MAP * ~NOTFOUND`,
        `--ignore-certificate-errors-spki-list=${pin}`,
        '--no-proxy-server',
        '--disable-background-networking',
      ],
    })

    async function newBrowserContext(options = {}) {
      const context = await browser.newContext({ ...options, proxy: undefined, ignoreHTTPSErrors: false, serviceWorkers: 'block' })
      await context.route('**/*', route => allowedOrigins.has(new URL(route.request().url()).origin)
        ? route.continue()
        : route.abort('blockedbyclient'))
      await context.routeWebSocket('**/*', socket => socket.close({ code: 1008, reason: 'Fixture WebSockets are disabled' }))
      return context
    }

    return { webOrigin, portalOrigin, newBrowserContext, close }
  } catch (error) {
    await close().catch(() => {})
    throw error
  }
}
