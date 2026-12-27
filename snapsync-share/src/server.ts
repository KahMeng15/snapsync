import dotenv from 'dotenv'
dotenv.config({ path: '../.env' }) // Fallback to root .env if running locally

import express from 'express'
import http from 'http'
import compression from 'compression'
import helmet from 'helmet'
import cors from 'cors'
import path from 'path'
import fs from 'fs'

import { config, logger, shareRateLimiter, getShareBasePath } from '@snapsync/shared'
import shareRoutes from './routes/share'

const app = express()

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'"],
      'style-src': ["'self'", "'unsafe-inline'"],
      'img-src': ["'self'", 'data:'],
      'connect-src': ["'self'"],
      'frame-ancestors': ["'self'"],
    },
  },
}))
app.use(compression())
app.use(express.json())

const corsOptions = {
  origin: process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
    : false,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
}
app.use(cors(corsOptions))
app.use(shareRateLimiter as any)

// Mount path of the share app, derived from SHARE_BASE_URL (e.g. https://host/apps/snapsync/share → /apps/snapsync).
// Legacy SHARE_BASE_PATH is still honored via getShareBasePath()'s fallback.
const basePath = getShareBasePath()

app.use(`${basePath}/api/share`, shareRateLimiter as any, shareRoutes as any)
// Also mounted under the /share segment itself, so everything the guest app needs
// lives inside <basePath>/share/... and proxies only need to forward that one path.
app.use(`${basePath}/share/api/share`, shareRateLimiter as any, shareRoutes as any)

// Resolve path to docs/index.html
function getDocsPath(): string {
  const candidates = [
    path.resolve(process.cwd(), 'docs/index.html'),
    path.resolve(__dirname, '../docs/index.html'),
    path.resolve(__dirname, '../../docs/index.html'),
    path.resolve(__dirname, '../../../docs/index.html'),
    path.resolve(process.cwd(), '../docs/index.html'),
    path.resolve('/app/docs/index.html'),
    path.resolve('/docs/index.html'),
  ]
  return candidates.find(p => fs.existsSync(p)) || path.resolve(process.cwd(), 'docs/index.html')
}

// Redirect root / to the share basePath
app.get('/', (req, res) => {
  res.redirect(`${basePath}/`)
})

// Redirect /snapsync/share and /snapsync/share/ to /snapsync/
app.get([`${basePath}/share`, `${basePath}/share/`], (req, res) => {
  res.redirect(`${basePath}/`)
})

// Serve documentation / landing page at the share basePath
app.get([basePath, `${basePath}/`], shareRateLimiter as any, (req, res) => {
  res.sendFile(getDocsPath())
})

const publicPath = [
  path.join(process.cwd(), 'public'),
  path.resolve(__dirname, '../public'),
  path.resolve(__dirname, '../../public'),
].find(p => fs.existsSync(p)) || path.join(process.cwd(), 'public')

// Rewrite built-in paths in index.html for the configured base path and expose it to the frontend script
function sendIndex(res: express.Response) {
  fs.readFile(path.join(publicPath, 'index.html'), 'utf8', (err, html) => {
    if (err) {
      res.status(500).send('Internal Server Error')
      return
    }
    const rewritten = html
      .replace(/\/snapsync\/share\/app\.js/g, `${basePath}/share/app.js`)
      .replace('</head>', `<script>window.__BASE_PATH__ = ${JSON.stringify(basePath)}</script></head>`)
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
    res.send(rewritten)
  })
}

app.use(`${basePath}/share`, express.static(publicPath, { index: false }))

app.get(`${basePath}/share/*`, (req, res) => {
  sendIndex(res)
})

const port = parseInt(process.env.PORT || '3001', 10)
const server = http.createServer(app)

server.listen(port, () => {
  logger.info(`Share server listening on port ${port}`)
})
