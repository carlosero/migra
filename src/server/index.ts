import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { APP_VERSION } from '../shared/version'
import { createApp } from './app'
import { hashPassword, prepareDummyHash } from './auth'
import { loadConfig, missingDatabaseMessage } from './config'
import { ensureDevAccounts } from './devAccounts'
import { Accounts } from './domain/accounts'
import { OAuthStore } from './domain/oauth'
import { Tasks } from './domain/tasks'
import { describeError } from './errors'
import { type CleanupTask, scheduleCleanup } from './maintenance'
import { migrate } from './migrations'
import { connect } from './sql'

// In the build, this file is dist/server/index.js and the client is dist/client.
// From source (npm run dev) there is no built client: Vite serves it.
const builtClient = fileURLToPath(new URL('../client', import.meta.url))
const clientDir = existsSync(`${builtClient}/index.html`) ? builtClient : null

const config = loadConfig(process.env, clientDir)

if (!config.databaseUrl) {
  console.error(missingDatabaseMessage(config.production))
  process.exit(1)
}

const sql = connect(config.databaseUrl)
try {
  const applied = await migrate(sql)
  if (applied > 0) {
    console.log(
      `Base de datos al día: ${applied === 1 ? '1 migración aplicada' : `${applied} migraciones aplicadas`}.`,
    )
  }
} catch (error) {
  console.error('No se pudo preparar la base de datos:', describeError(error))
  await sql.close().catch(() => {})
  process.exit(1)
}

const accounts = new Accounts(sql)
// An unknown email must take as long as a known one from the first login on.
await prepareDummyHash()

// Development only: the two accounts of .env.example, so there is always a way in.
if (config.devAccounts.length > 0) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const created = await ensureDevAccounts(accounts, config.devAccounts, hashPassword, timezone)
  for (const dev of config.devAccounts) {
    const made = created.includes(dev.email.toLowerCase())
    console.log(`Cuenta de desarrollo: ${dev.email} (${dev.name})${made ? ' · creada ahora' : ''}`)
  }
}

if (!config.signupOpen) {
  console.log('El registro de hogares nuevos está cerrado (MIGRA_SIGNUP): solo con invitación.')
}
if (config.production && !config.appUrlSet) {
  console.warn(
    `Falta APP_URL (la dirección pública de la app): el MCP solo atiende en ${config.appUrl} y Claude no puede conectarse.`,
  )
}

// What is no longer useful goes now and once a day.
const tasks = new Tasks(sql)
const oauth = new OAuthStore(sql)
const cleanupTasks: CleanupTask[] = [
  { name: 'las sesiones caducadas', run: () => accounts.deleteExpiredSessions() },
  { name: 'los pendientes borrados hace más de 7 días', run: () => tasks.purgeDeleted() },
  { name: 'los códigos de OAuth vencidos', run: () => oauth.deleteExpiredCodes() },
  { name: 'los tokens de OAuth caducados', run: () => oauth.deleteExpiredTokens() },
  { name: 'las apps de OAuth que nunca se conectaron', run: () => oauth.deleteUnusedClients() },
]
const stopCleanup = scheduleCleanup(cleanupTasks)

const app = createApp({ config, sql })

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(
    `migra ${APP_VERSION} escuchando en el puerto ${info.port}` +
      (config.production ? ' (producción)' : ' (desarrollo)') +
      (clientDir ? '' : ' · solo API'),
  )
})

function shutdown(): void {
  stopCleanup()
  server.close(() => {
    sql.close().finally(() => process.exit(0))
  })
  setTimeout(() => process.exit(0), 5_000).unref()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
