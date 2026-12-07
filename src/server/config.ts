/** An account created at startup in development, so there is always a way in. */
export interface DevAccount {
  name: string
  email: string
  password: string
}

export interface ServerConfig {
  production: boolean
  port: number
  /** Postgres connection string (DATABASE_URL), or null when it is missing. */
  databaseUrl: string | null
  /** New households can be created unless MIGRA_SIGNUP is «closed» (invitations always work). */
  signupOpen: boolean
  /**
   * Outside production, the two accounts of .env.example, in the same
   * household: «Ana» (MIGRA_DEV_EMAIL/PASSWORD) and «Luis» (MIGRA_DEV_PARTNER_…).
   */
  devAccounts: DevAccount[]
  /** Built client (`dist/client`) to serve, or null to serve only the API. */
  clientDir: string | null
  /**
   * The public address (APP_URL), as an origin: the address of the MCP and the
   * OAuth issuer. Without a valid one, http://localhost and the port.
   */
  appUrl: string
  /** Whether APP_URL gave it (in production it has to). */
  appUrlSet: boolean
}

export const DEFAULT_PORT = 3001

/** The origin of an http(s) address, or null if it is not one. */
function publicOrigin(value: string | undefined): string | null {
  const text = value?.trim()
  if (!text) return null
  try {
    const url = new URL(text)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null
  } catch {
    return null
  }
}

export function loadConfig(env: NodeJS.ProcessEnv, clientDir: string | null): ServerConfig {
  const port = Number.parseInt(env.PORT ?? '', 10)
  const httpPort = Number.isInteger(port) && port > 0 ? port : DEFAULT_PORT
  const appUrl = publicOrigin(env.APP_URL)
  const production = env.NODE_ENV === 'production'
  const devAccount = (name: string, email?: string, password?: string): DevAccount[] =>
    !production && email?.trim() && password ? [{ name, email: email.trim(), password }] : []
  return {
    production,
    port: httpPort,
    databaseUrl: env.DATABASE_URL?.trim() || null,
    signupOpen: env.MIGRA_SIGNUP?.trim().toLowerCase() !== 'closed',
    devAccounts: [
      ...devAccount('Ana', env.MIGRA_DEV_EMAIL, env.MIGRA_DEV_PASSWORD),
      ...devAccount('Luis', env.MIGRA_DEV_PARTNER_EMAIL, env.MIGRA_DEV_PARTNER_PASSWORD),
    ],
    clientDir,
    appUrl: appUrl ?? `http://localhost:${httpPort}`,
    appUrlSet: appUrl !== null,
  }
}

/** What to do when DATABASE_URL is missing (never prints a connection string). */
export function missingDatabaseMessage(production: boolean): string {
  return production
    ? 'Falta DATABASE_URL: en Coolify, copia la «Postgres URL (internal)» de migra-db en las variables de la app migra (como secreta) y vuelve a desplegar.'
    : 'Falta DATABASE_URL: copia .env.example a .env y levanta Postgres con «docker compose up -d --wait db».'
}
