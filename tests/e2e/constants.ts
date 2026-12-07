// Test-only values for the local production build started by Playwright.
export const E2E_PORT = 3101

// The Postgres of compose.yaml. Each run recreates the E2E_DATABASE database in it.
export const E2E_ADMIN_DATABASE_URL =
  process.env.E2E_ADMIN_DATABASE_URL ?? 'postgres://migra:migra@localhost:5435/migra'
export const E2E_DATABASE = 'migra_e2e'

export function e2eDatabaseUrl(): string {
  const url = new URL(E2E_ADMIN_DATABASE_URL)
  url.pathname = `/${E2E_DATABASE}`
  return url.toString()
}
